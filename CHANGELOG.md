# Changelog

All notable changes to Proof of Stock. Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
Versioning: [SemVer](https://semver.org/).

- **Major:** a breaking change to an answer's shape: a field removed or renamed, a unit changed, an enum value removed,
  or a schema in `schemas/v2/` or `docs/reference/passport.schema.json` changed incompatibly.
- **Minor:** new fields, tools, routes or pages.
- **Patch:** fixes that keep every shape.

The version is in `package.json`, and the site footer, the MCP `serverInfo.version` and the header of every docs page read it from there. No page writes it into its own text: a number written in two places is a number that goes wrong in one of them.

## [Unreleased]

### Added
- **An AI Catalog at `/.well-known/ai-catalog.json`** (owner, 30.12, for the PulseMCP listing). One entry, our MCP
  server, pointing to its Server Card, with the name and version of `server.json`.
- **Three articles for a person who holds a stock token** (owner, 27.12), each read from the issuers' own documents and
  linked to them: whether the token makes you a shareholder (`/articles/do-i-own-the-stock`), where the dividend and the
  vote go (`/articles/stock-token-dividends-and-voting`), and what the documents say if the issuer, the firm holding the
  shares or the listed company fails (`/articles/stock-token-issuer-bankruptcy`). They are in the sitemap, in llms.txt
  and on /articles/.
- **Articles: longer, dated pieces at /articles/** (owner, 25.12). Each one is a page of its own with an "Updated"
  line, the site's head and an Article in its JSON-LD, listed on /articles/, in the sitemap and in llms.txt, and linked
  from the footer and the docs home. The text is markdown rendered with every HTML tag from it shown as text and only
  the site's own links, web links and in-page anchors kept. An article that describes behaviour still in review waits
  for it: it has no page, no index entry and no sitemap line until the code it describes is in the build.
  - `scripts/articles-import.mjs` turns an editor's draft into the article file and drops the parts meant only for
    editors (source markers, editor notes, the internal sources list); it refuses a result that still carries one.
- **A script to test us in bulk without trusting us** (`scripts/check-us.mjs`, `docs/how-to/check-us.md`).
  One file with no dependencies: it reads the issuers' own lists and the chain, works out the right answer for a random
  sample of listed addresses and of addresses that must not be listed, and only then asks our public `/api/verify`. It
  keeps apart what agrees, what disagrees, where we gave no verdict and what it could not check; an unread source is
  never counted as agreement. The seed repeats a sample, `--json` keeps the record, and the exit codes are closed.
- **The dividends and splits Coinbase has announced, on every Coinbase token's passport.** The service reads Coinbase's
  public list of corporate actions every five minutes and shows what is announced for a contract and not yet applied:
  the kind, the dates and the rate or ratio as Coinbase gives them, a link to Coinbase's own entry and when it was read.
  It is the new field `corporate_actions` in the passport over HTTP and MCP (Base only), a row "Dividends and splits"
  on the share's page (`/token/<ticker>`; the home page's full passport view does not have it yet), and a part of
  `/api/status`, the status page and `get_data_freshness` with its own state, left out of the overall one. A list that
  was not read is said as `not_read`, never as none announced. Coinbase does not give the new multiplier there, so none
  is computed and `multiplier_pending` stays `null`. `check_before_buy` carries the announced actions as evidence beside `multiplier_not_pending`; its decisions do
  not change.
- **/desk: tokenized stocks on Solana against the real share.** The premium of each token's pool price over the
  issuer's share price times the token's multiplier, with flags for what could make it wrong. The page shows a
  scheduled collection with its time; with none, or an old one, it says so and shows no numbers.
  The footer links it under Product. It shows prices only: Solana tokens are not covered by the issuer check.
- **The HTTP reference names every public status route** (owner, 24.12). `/api/status/b20/events`,
  `/api/status/heartbeat`, `/api/status/limits` and `/api/status/sitemap` are described beside the other monitoring
  routes under `GET /api/status`, and `/api/exam/badge.json` has its own entry under `GET /api/exam`: what each answers,
  its parameters, its cost and its caching. The live audit no longer warns that they are undocumented.
- **GeckoTerminal is credited where its data may be in a number.** The home page's tape and terminal, the preview
  terminal's gaps and token views, `/now` and the `/token` pages say "On-chain data provided by GeckoTerminal", with a link.
- **The home page shows our track record** (owner, 30.12): look-alike cases with the day counting started, how many of
  them were our own error, and the daily anchors in Bitcoin, each worked out when the page is built. A figure that
  cannot be read is left out.
- **/integrators says what to paste.** It opens with a quick start: pick what you build, then copy (a live badge for a token, the MCP command, or the email for a key). Two kits on the page: for venues, launchpads and wallets (check a contract
  address before showing it) and for AI agents (check a purchase before signing it), each with its code and what to do
  with every answer. The page now opens with that question; the resale rules are unchanged.
- **The long sections of /integrators are closed** (30.12): the quick start stays open and each kit is one line that opens on a press or a link to it.
- A check that no workflow of the source repository can use a billed machine, and one command that sends the cleaned public copy to a candidate branch of the public repository.
- **A light theme, chosen with a switch in the site bar** (owner, 01.01.2027). A warm paper, with no glows and no
  decorative shadows; the terminal is light with the page. The choice is remembered on the visitor's device.
- **`check_before_buy` says what clears each rule it could not check.** An `unknown` now carries `unchecked_detail`: the
  rule, its reason, and `clears`: `human_only` (the token list this check reads does not say), `market_open` (the
  issuer's price has not moved since its last update and the US market is closed), `retry`, `wallet_address`, `other_issuer` or `other_rule`. `unchecked` stays as it was, and no
  decision, code, action or rule changed.
- **A ready question for the human.** When the action is `ask_human`, `human_question` holds plain sentences an agent can
  pass on word for word: what could not be checked and why, then the choice, no buy first, with a reply of its own for
  each way on. It names `strict: false` only where that changes something, and only on the reply "weaker check": a plain
  "yes" never leads there. With every other action it is `null`.
- **Alerts for the chains served for verify alone**, while one of them is on: a list that is not read or lost more than
  half, most listings held, readings that are old, nodes that do not agree. The site writes how each chain stands to a
  file on its own host; no answer changes, and with both switches off nothing is written or checked.

### Changed
- **The article on closed-market prices** says why the price differs at night and at the weekend and what each of the
  two prices is for, and that some venues trade US stocks overnight on weeknights.
- **Corrected: Coinbase does publish a list of announced dividends and splits.** The article on trusting a pre-trade layer said that
  we knew of no Coinbase source for pending multiplier changes. There is one. The
  other articles that said so, or could be read so, are corrected.
- **`check_before_buy` asks your human as soon as one rule needs them.** An `unknown` with a rule only a human clears is
  now `buy_unverified` with the action `ask_human`, even while other rules wait for time, as on Base with the US market
  closed. It was `buy_unknown`, `ask_again_later`, and waiting alone never cleared it. `next` still gives the timed
  re-check, after `ask_human`. No decision and no rule changed.
- **The B20 transfer rules are read in larger Multicall chunks** (owner, 24.12: the background reads cost more node
  calls than they needed). Each aggregate3 now carries up to a thousand calls instead of two hundred, so the same reads,
  at the same block, from the same two nodes, take several times fewer calls. The reads still run every 5 minutes and
  are still compared node against node.
  - A chunk a node refuses for its size (an HTTP 413, or a gas or size error, never a rate limit) is read again as two
    halves at the same block, each once, so a node that lowers its cap slows the read down instead of breaking it.
    The provider's own error text is never kept; the failure carries one fixed word.
- **The docs and the check_before_buy tool say Coinbase may change a Base multiplier with no notice** (owner, 25.12).
  Coinbase's list publishes no pending multiplier, and a change can take effect in the block that announces it, so on
  Base `multiplier_not_pending: true` (`basis: not_reported`) and `multiplier_pending: null` mean no change was
  published, not that none is coming. An agent reads `multiplier` again right before it signs. Wording only: no rule,
  default or answer changes. In the passport, HTTP and tools references, the methodology, the check-before-buy how-to,
  the MCP tool description and its `multiplier_not_pending` policy field, and the guard README's known limits.
- **The guard README describes `failOpen` in full** (owner, 25.12): what it does, its default, the cases it lets a buy
  through and those it never does, when to set it, and the risk. README only, for the unpublished 0.7.2; no code changes.
- **The PosGuard testnet beat unit has memory, CPU and task limits** (`pos-guard-beat@.service`). A runaway or hung beat
  cannot take memory or CPU from the site on the same host. A host that has the unit installed installs it again and runs
  `systemctl daemon-reload`: until then the unit drift check stops the next deploy.
- **Test browsers run without a crash reporter.** The crash handler can leave the browser's process group, so no kill of
  the browser reaches it. A browser that crashed first also has its process group killed on the way out, for any helper
  left in it. Tests only: the site is unchanged.
- **The code reader has a second free node on Robinhood Chain** (owner, 25.12). Robinhood Chain had one free node
  (its public node), so every slot it read was confirmed by the host's paid node, and its upgrade-event answer was
  taken unconfirmed. A second keyless node, run by another operator than the chain's own and the host's, now confirms
  both: a whole read and an events read are kept on two free operators' agreement, without the host's node. Before it
  was added it was probed against what the reader asks: state at a block pinned a cycle back, eth_getLogs over a
  cycle's window with a hundred addresses, batches at the free-node pace, a plain client.
  - When the second node does not answer the events read at all (it is down, or the window is older than it serves
    without a key), the public node's answer is taken alone and counted, as before the second node came, so its
    outage never turns every refresh into a whole read on the host's node. An answer that differs is never taken alone:
    the host's node settles it. The second node's answer is never taken alone either: when the public node fails the
    events read, every slot is read, confirmed by the second. Base keeps its rule (confirmed, or every slot is read).
  - `/api/status` `code_reader.free_nodes` reads 2 on Robinhood Chain.
- **The docs no longer say that Coinbase publishes nothing about a coming change.** Its token list carries no pending
  multiplier, which stays true; its separate list announces dividends and splits. Corrected in the passport, HTTP and
  tools references, the methodology, the legal page, the `check_before_buy` texts and seven articles.
- **Ondo's list is read with far less garbage** (memory of the public web process, 27.12). The CSV parser built every
  field one character at a time; it now slices the fields out of the text and gives exactly the same rows. The records
  kept between reads hold copies of their fields, never views that would keep the whole file in memory. No answer
  changes.
- **/desk: a token the price source did not answer for is listed as not read**, with no numbers, and is no longer
  left off the board.
- **The home page is shorter: what it said twice is said once** (owner, 24.12, after an outside read of the page and a
  prototype). The comparison with a typical scanner is one line, "A scanner tells you what the token is. We tell you
  what your trade will do."; the running strip of gaps is gone (/now has them all); the look-alike board is one line
  with the open count and a link to Look-alikes; the points, the paid pass, the tool list and the builders' links under
  the connect tabs are one "More in Docs" link, beside llms.txt and the MCP registry and Glama listings; the old
  "questions this page used to answer" paragraph is one short link to their place in the methodology, and the section
  numbers ("01 ·") are gone.
  - The hero card folds its proof, the issuer list's hash, the block and the daily public exam, under "Proof" at its
    foot, and its link goes to a dry run on /demo. Its rows come in one by one and its live dot pulses, the motion the
    comparison table had; a card the browser has already painted keeps its rows and only its ticks and dot move. While
    the page is open the card renews itself from /live-example as before, and the exam figure fills in on a renewed card.
  - The counts under the hero are three: checks, issuer tokens and look-alikes. While the page shows Base only, the
    look-alike count is Base's, the same figure the look-alikes line says. /status still shows the program count.
  - Every old link into the page still lands: #dry-run, #compare, #dry-live, #tape, #findings stay as empty anchors
    where their blocks stood; #pay opens how to pay, and the old questions open their place in the methodology.
  - The browser canary reads the daily exam from the hero card's Proof, where it now stands; a missing exam line there
    can also mean the card holds no live answer.
- **The site bar: Demo Agent, Look-alikes, Docs, Pricing**, then "Scan a wallet" and "Connect your agent". Now moved to
  the footer; Impostors is called Look-alikes (its address stays /impostors). On the home page the bar's Connect button
  shows only once the hero's own has scrolled out of view, with no shift of the layout; without script it always shows.
- "Scan a wallet" is now in every page's footer too (not on /scan itself).
- **The home page's footer is the same four columns as every other page's** (owner, 30.12), in place of its single row of
  links. Contact, X and Telegram are left to the icons below them, and Status keeps its live dot.
- **No date is promised for an accuracy figure of the guard** (30.12). `/record` and `/status` say that none is
  published. `/api/history` keeps its fields: `track_record.accuracy.state` stays `measuring` until a result exists,
  and `since`, `window_end` and `result_after` are null. The article on trusting a pre-trade layer drops the same claim.
- **The home page has its comparison, its price tape and this week's look-alikes back, shorter, with fresh motion**
  (owner, 25.12: the cut of 24.12 left a first visitor with no picture of what the site does). Everything else the cut
  did stays: the menu, the hero card, the three counters, the collapsed connect block, the footer, the Proof drawer.
  - The comparison under the hero: five rows (listed, price, size, sell-back, proof), a typical token scanner beside
    the card's live answer. As it comes into view the scanner's column stands still and ours resolves row by row, a thin
    highlight running down the rows. A fresh answer brings its comparison with the card.
  - The price tape above the terminal: a thin band of each issuer token's on-chain price against the issuer's, furthest
    first, coloured by the size of the gap; a click opens the token's passport in the terminal. Base alone while the
    page hides Robinhood Chain. It loops seamlessly once in view and pauses under the pointer; a button on the band
    pauses and resumes it on a touch screen; the keyboard stops it, so a focused price is in view (a click or a tap
    never throws it back; a browser without `:has()` stops it on any focus), and the focus leaving the band brings the
    loop back to its start (a switch to another window keeps the place). It reads
    `/api/overview` for the chains shown again every minute while the tab is shown.
  - This week's look-alikes: the five freshest on the published list, each by the issuer's symbol it copies, how, its
    contract cut short and its age (never the token's own name or symbol), the open count the strip says, and what
    wallets paid for look-alikes on the chain as `/api/impostors` publishes it (the chain's total, never a figure per
    look-alike; "up to" when the total may count a wallet twice, as on Look-alikes). Rows slide in and the counts roll
    up once; the list is read again every five minutes, each row one line so a new one moves nothing.
  - The old links land on the blocks again: `#dry-run`, `#compare`, `#dry-live`, `#tape`, `#findings`, `#board-title`.
  - Under reduced motion, for a program and without script, every block stands whole as the server wrote it.
- **The terminal on the home page is the new one.** One line takes a ticker, a company name or a contract address, and
  the answer for your amount stands under it: whose token it is, then the price in this pool against the issuer's.
  Old links (`?q=`, `?base=`, `?chain=&address=`) open there. The amount field asks a route of its own for the page, the same
  check as `check_before_buy`, under its own limit, apart from the free units.
- The list of largest gaps puts those measured against an older issuer price under their own subheading, and on a phone
  the bar takes a row of its own.
- The terminal's script and stylesheet are served from a folder named by their contents, so a release reaches a returning
  visitor whole.
- If the terminal's script does not run, its frame says after 8 seconds that it did not load, with a link to refresh.
- A refused check says "Many checks right now. Try again in a minute.", and what is already known stays on the card. An
  unknown share multiplier is said on the card and in the agent view, and the issuer's token links to its share's page.
  The server logs the number of refusals once a day, with no address.
- **One page edge from 761px: the landing, /now, /impostors, /demo and /pricing line up** (outside layout review, 24.12).
  Each is the wide column with the same side gutter, so their left and right edges match from page to page. On the
  landing every block under the hero now runs on the hero's edge (the counts strip keeps its narrower centred band);
  /demo moves from the text column to the wide one; /now and /impostors take the shared gutter, and /now opens as its
  sibling tabs do: their top space, their page headline size and a sans lead. The site bar's brand and call stand on the
  content's edges instead of the window's on a wide screen; on the docs, on the edges of their own grid. A phone (760px
  and under) keeps its layout, and no text changed.
- **`issuer_listed` now asks for `check_before_buy`, not `buy_ok`.** The issuer's list says whose contract it is; it
  says nothing about price, size or liquidity. `buy_ok` now comes only with `buy_allowed`, from check_before_buy.
  An agent that bought on `/verify` alone must call check_before_buy first. No code or action was added or removed.
  - A signed verdict made before this change with `issuer_listed` and `buy_ok` no longer verifies (R6_code).
- **The mutation locks run in twenty-eight shards, and all but the newest locks are weighed from a full run's own logs**
  (`scripts/lock-weights.json`). There were too many for twenty-four to stay within the time limit on a busy host; the
  limit is as it was.
- **The public copy's lock weight table names only the locks that are in it.** A row for a private lock had turned the
  public CI red.
- **The two heaviest browser canary locks are cut in two** (`tests/locks/canary-browser-checks-3` and `-4`, now also
  `-5` and `-6`). Same mutations, divided, the ones that run longest in files of their own, so no single canary lock
  weighs on one lock shard as much; `scripts/lock-weights.json` prices the parts until the next lock job logs replace
  them.
- **/status, /history and /scan stand on the shared page edge from 761px** (owner, 24.12). Their content ran a narrower
  column than the site bar above it; now it runs the wide column with the same side gutter, so its left and right edges
  match the bar's and every other tab's. The cards and lists on /status and /history widen and their running text keeps a
  70ch measure; on /scan the head, the form and the result stay centred and the three cards under them fill the column.
  A phone (760px and under) keeps its layout, and no text changed.
- **Home page and footer redrawn** (owner, 01.01.2027). The home page is drawn in the terminal's colours and surfaces:
  one column, each block a panel. The terminal stands right under the opening block, and the comparison follows it.
- The footer, on every page, has the brand and the network on the left and three columns of links (Product, Build,
  Community), then the disclaimer and the legal pages.
- **Code comments and test names now name our own receipt check and check_before_buy plainly.** Wording only, no change in behaviour.
- **/now opens with the rows whose issuer price is current, by the gap**; rows measured against an older issuer price
  follow under their own subheading, as in the terminal. A click on a column sorts all rows as one list.
- **PosGuard docs: what "acquirable" covers, and the known limits.** The trust statement says the guard reads no market
  hours, splits or multipliers, and names its limits: a refusal lasts only as long as a halter renews its leases (no
  admin key, no denylist, by design), and an anchored-then-hidden identity keeps its time until someone clears it. The
  fixed guard was redeployed on Base Sepolia on 26.12.2026 (testnet only).
- **PosGuard (TESTNET ONLY): the fixed guard is redeployed on Base Sepolia** (26.12.2026), at
  `0x07fEF10Bd1F4eEb26db3E55F37E5aE163Eed3EAC`, with new testnet stand-ins and test tokens; the contract sources are
  verified on Sourcify. It supersedes the earlier testnet guard. No halter or beater was granted at deployment. It protects
  nothing, and its tokens are worthless test tokens.
- **The pictures shown with a shared link are redrawn** (owner, 27.12). The articles' pictures and the site's own picture
  share one plainer, more serious style: a header with the site's name, the words, and one engraved drawing. The site's
  picture no longer shows a terminal window or the address line under it. Each picture's description in words says what
  the new drawing shows.
- Look-alike rules and data collectors added from now on will not be published; what is public stays, and what you need
  to check a listed or not-listed verdict is public.
- **The host's live simulate_buy probe runs about every 30 minutes instead of every 15** (owner, 25.12: fewer paid node
  calls). `stp-health` still runs every 15 minutes and reads the faults the site served on every pass; the probe's three
  calls run on every other pass, when 25 minutes or more have gone since the last run its state file keeps
  (`scripts/stocks/probe-cadence.mjs`). A lost state file, a late pass or a clock that stepped back never skips it twice
  in a row. Two failed runs in a row are still the alert, so a broken simulate_buy is now told about an hour after it
  broke; the outside canary and the hourly MCP tool watch still cover the same path. No timer or unit changed.
- The README opens with one command that shows a look-alike caught, above the badges.
- Home page, "Our record, dated": the zero is labelled as false flags, and the line under the cards says the cases there are for the shown chain only.
- **stp-web's node calls are counted by source** (node budget, 24.12: the hourly `[rpc-usage]` line could not tell
  background work, our own probes and real agent traffic apart). The B20 reader, the code reader, the co-issuer lists
  and the rest of the 5-minute refresh each write a line of their own (`b20`, `code-reader`, `co-lists`, `refresh`), and
  the requests of our own probes, known by their user agent, write `own-probes`. stp-web's own line keeps every other
  request. The names are a closed set of fixed words; nothing a request sends becomes one, and a probe's user agent only
  decides which line a call is counted on. Counts only, in the host's journal: no public answer changes.
- History (`/api/history/series`): a day older than the last 7 takes 3 times the series credits, and such token-days are limited each UTC day (500 for all buyers, 100 for one address or key). A range one pass cannot pay for is refused before any payment.
- **Every 5xx answer is counted with its reason, and /stats says why** (owner, 23.12: the status line said how many 5xx
  answers there were today, and nobody could tell why). Each 5xx is tagged where it is made with a word from one
  closed list (apps/server-5xx-reasons.mjs): `registry_not_loaded`, `registry_stale`, `held:<the hold's reason>`,
  `restarting`, `upstream`, `busy`, `timeout`, `unhandled`, `other`. A 5xx nobody tagged is `other`, and nothing a caller sends ever becomes a
  word. The server timings' day file keeps the counts as `s5xx_by` per route group; an older file still reads, and
  its 5xx count as `other`.
  - The status line names each route and its reasons, and the Server panel's 5xx cell shows them on hover.
  - The designed refusals (a list not loaded or not fresh, a held record, a payment refused during a restart) no
    longer light the red dot on their own: only when they pass 1% of that route's requests and number at least five.
    A crash or a bug's throw (`unhandled`), simulate_buy's hard deadline (`timeout`) or an unexplained 5xx (`other`)
    is always a problem; `upstream` and `busy` follow the share rule, in amber. A hold for the factory mirror's failed
    chain read counts as `upstream`.
  - The faults stp-health reads (apps/route-faults.mjs) follow the same split: a tagged designed refusal, upstream or
    busy 503 is "unavailable", an `unhandled` one is a server error, and a tagged 500 or 502 always alerts; with no tag
    the headers decide, as before.
- **The docs say what a restart does to the list of announced dividends and splits.** A read in which most entries are
  suddenly gone is not believed at once; the copy it is compared with is kept in memory, so after a restart the first
  full read is taken as it is. The HTTP reference no longer reads as if Coinbase announced nothing about a
  coming change of the multiplier.
- **The host's alert about that list says what is missing:** a good copy of it and for how long, because a read can fail
  and can also be refused.
- **What a signed verdict covers is said wherever one is described.** It signs the `code` and the `action`; the words of
  `human_question` and the steps in `next` are advice without a signature. Nothing about the signature changed.
- **Automated browsers are no longer counted as people** (owner, 25.12). A program that drives a real browser runs the
  page's script like a reader, so a wave of them counted as people. A visitor-day that saw only the landing page, came
  from no link (no Referer, no utm_source, no passport in its address), had no recorded action and stayed under 10
  visible seconds is now counted apart, as "automated browsers", under Not people on the owner's dashboard, and left out
  of every people count, the one on /status included (its note says so). The country is never a reason. Nothing new is
  stored: the rule reads the fields the counter already keeps, so it applies to every day still kept
  (deployment/STATS.md, "Automated browsers").
- **The /stats dashboard opens on 14 days** (owner, 24.12). The period switch still offers Today, Yesterday, 7 days and
  14 days; only the one chosen when the page opens moved from Today to 14 days. The server already reads the 14 days
  the page shows, so nothing else changes in what it reads.
  - The 7- and 14-day tiles say "incl. today" in their label instead of their bottom line, and the 14-day average reads
    "avg N a full day", so each tile keeps its 112 px on a phone.
  - The line above each list is set in the page's sans font, not mono: over 7 or 14 days the MCP calls line wrapped at
    1440 px and pushed the Overview past one screen of 900 px.
  - On a phone, a chart of 11 bars or more shows every other value under its bars, today's kept, each on one line:
    a value under every one of 14 bars ran into the next. Every value still shows on a tap.
- **Dark is what every visitor sees until they choose otherwise.** The site no longer turns light because the device
  is set to a light theme. The embeddable widget is unchanged: it still follows its host's `data-theme`.
- **/privacy says what the switch keeps**: the theme you chose, in your browser's local storage, only if you press it.
- A stock page opens with a short plain summary and the cards; the full answer with contracts follows below them.
- **An ordinary word is not a claim: "Root"/ROOT is a borrowed ticker, not a look-alike** (site audit, 24.12). When a
  token's name and symbol are one and the same ordinary word, equal to the ticker (`Root`/`ROOT`, `Snap`/`SNAP`,
  `Vale`/`VALE`), nothing in it points at the share: it is counted as `ticker` and no longer published, under
  `registry_name` and `name_and_symbol` alike. `echo` joins the word list. `compass`/`COMP` still counts: the name is the
  company's. `/verify` for such a token still answers `not_listed` and `do_not_buy`.
  - The name is compared as written: `Root, Inc.`/`ROOT` and `Snap Inc.`/`SNAP` stay look-alikes, and any letter that
    is not plain ASCII in either field after Unicode normalization (NFKC) keeps the case: a Cyrillic or Greek letter
    and an accented Latin one (`é`) alike, so a confusable copy fails closed. Full-width letters become plain ASCII in
    that normalization and are read as the word.
  - Brand words stay published (owner, 24.12): `UBER`, `YETI` and `DAVE` are never narrowed.
  - Never on an address that starts like the issuer's own (the start `/verify` reports as `issuer_like_address` on
    Base, read on every chain): there an ordinary word in both fields is still a look-alike, as a distinctive ticker is.
  - Case rule `impostor-strong-v5`. A case opened under an older rule that v5 no longer holds closes with
    `gone_reason: rule_narrowed`; the token did not change. The methodology's known limit about `Snap`/`SNAP` is gone.
- **"Look-alike", not "fake", on /impostors and /demo.** The pages name what the rule finds, not intent:
  "Look-alike · copies …", "Stop. That is a look-alike.", "N wallets bought this look-alike".

### Removed
- The old terminal's commands that the new one has no line for: how it works, matrix, exam, a wallet scan, the widget
  and the guides. The old matrix table (Base against Robinhood Chain) is gone from the pages; `/api/matrix` stays.

### Fixed
- **`check_before_buy` no longer says "ask again later" where waiting never helps.** A token another issuer lists
  (Ondo's on Robinhood Chain, Dinari's on Base) is now `buy_unverified` with the action `ask_human`, and an answer that
  only lacks your wallet's address is too, with `pass_wallet` in `next`. When another rule is unknown for a reason time
  can clear, `ask_again_later` still follows. No decision and no rule changed.
- **`after_s` is the real wait where we know it.** While the issuer's price stands still since the close, it counts to
  the next opening of the US market (weekends and holidays included), between a minute and a day. Otherwise it stays 60.
  For a token its issuer priced after the close it is a quarter of an hour on a weekday, or the midnight before the next
  trading day.
- **The 402 for a used-up free minute carries `Retry-After`:** the seconds until the same call fits again without paying.
- **The sentence for a look-alike reads well when the copy has the same symbol:** "It copies X's symbol or name, but it is
  not the issuer's X."
- **The sample agent in the how-to has a timeout,** and a 200 that is not JSON is an unknown, not a crash.
- **The buy skill's command lines no longer crash on Windows as they exit** (flaky `spend.test.mjs`, 25-26.12).
  `agent-wallet.mjs`, `spend.mjs`, `buy.mjs`, `grant.mjs`, `sandbox.mjs` and `dashboard.mjs` ended with `process.exit()`,
  often right after their node calls. On Windows that can race a background thread of Node that is still posting to
  the main loop while it is torn down: libuv asserts and the process dies with `0xC0000409` after it has printed its
  answer, so a caller reading the exit code (`agent-wallet.mjs return` exit 6: sent, outcome unknown) saw a crash
  instead. Each now sets the exit code and lets Node end on its own; every answer, exit code and the order of what they
  do before ending is unchanged.
  - `grant.mjs` used to end itself 3 seconds after a grant was written; it now stops its page's server at that moment
    instead, closing the page's open connections, and Node ends on its own.
  - Tests hold it: `grant.test.mjs` runs the real `grant.mjs` against a stand-in node and expects it to end on its own
    (exit 0) a few seconds after the grant, with the page's connection still open; `buy.test.mjs` fails if any script
    of the skill calls `process.exit` again.
- **A link to an article shows the article's own picture** (owner, 27.12). In a post on X or in Telegram every article
  showed the home page's picture. Each article now has one of its own: its question in a few words and one drawing, with
  the picture described in words for a reader who cannot see it.
- **/status says what `/denylist.json` holds, not every open flag** (site audit, 24.12). Its row named the open flags of
  both chains as the file's size, while the free file names only the look-alikes first seen in the last 14 days. It now
  says "N addresses first seen in the last 14 days, of M open flags", from the new `lookalike_feed.in_window` and
  `lookalike_feed.listed` in `/api/status`, counted by the file's own rules; without it, it gives the total only as "the last 14 days of M open
  flags", never as the file's size.
- **The terminal greeting and /status no longer call the tracked tokens "with prices"** (site audit, 24.12). The number
  was every token with a reading. The greeting now says "(T tracked, P with a usable gap now)" and the Price readings
  row on /status gives the same P, from the new `readings_priced` in `/api/status`: `priced` of `/api/overview`,
  counted by the same function, so the two never differ, and at most once a minute per chain.
- **/now and the terminal no longer say opposite things about one token's issuer price** (site audit, 24.12). With the
  US market open, /now said the issuer's price moves with it while the passport said that token's price had not
  updated. /now now says an issuer updates its price in steps, marks "not updated" under a row whose issuer price is
  older than the passport's own line for `reference_held_market_open`, and counts those rows under the chain heading.
  No row is hidden or moved; with the market closed, "held" works as before.
- **Visit counter: views are counted on every page that loads the counter.** The counter dropped the page's own report (shown,
  hidden, what was done) for most pages, while the page load was still counted. Every page that loads the counter is
  now on its closed list, under the same name as its load. Every ticker page is counted as `/token`, without the ticker.
  Nothing new is kept about a visitor. On the stats this is a break in the series from the deploy, not growth: a browser
  that opened only the pages whose reports were dropped was shown as one without a report, and now counts as a person.
- **The PosGuard testnet beat waits for its transaction by the clock, and its whole run ends before the unit's
  timeout** (ahead of the heartbeat start, 26.12). The 90-second wait for the beat to be mined counted only its
  2-second sleeps, not the time each receipt call took (up to 15 seconds), so a slow or hanging node could stretch it
  past the unit's 4-minute `TimeoutStartSec`; systemd then killed the run before it wrote its status file, and the
  reason was lost. The wait now runs from the send by the clock, each call gets no more than the wait has left, and
  the whole run, every RPC timeout in it, ends inside a budget that leaves time to write the status: reconcile reads
  stop where the time kept for the send begins, and a beat is sent only when the fee reads, the send and the full
  wait still fit. A wait that runs out is `not_mined` with the seconds waited and the last call's error. The deadlines
  run on a monotonic clock, and every failed run writes its status, one no check foresaw too (reason `error`), so the
  last good status never stands for a run that failed.
- **The unit drift check asks systemd about template units through their loaded instances** (26.12). It asked
  `systemctl show` about `pos-guard-beat@.service` by its bare name, which systemd refuses, and a swallowed error read
  as "no reload needed", so a template copied in but not reloaded passed. It now asks the instances systemd has in
  memory (`pos-guard-beat@*.service`); one that needs a reload is drift, and with none loaded nothing runs the old
  file. A yes wins over any other line, and stderr is never read as the answer. An answer that is not yes or no, for
  any unit, stops a deploy and a gate like drift; `POS_UNITS_DRIFT_UNKNOWN=warn` on `scripts/ship.sh` turns it into a
  `WARNING` naming the unit, for a transient fault checked by hand.
- **/desk shows no premium against a share price the market has traded past.** A held or earlier issuer quote with a
  trading session (or part of one) after it is marked *old share price* and gives no premium, since the difference may be
  only the share's own move. The page now says these are the last prices we received, and the issuer is asked for its
  quote even when a token's pools could not be read.
- **PosGuard's pages no longer name an outside audit as a coming step.** None has been done and none is promised; the
  contract stays on a testnet, and a mainnet step would be a separate decision.
- **The recipe "Re-check before you sign" does not trust your clock alone.** With a slow clock its code took an expired
  answer for a fresh one. It now also counts the answer's life from the moment you asked.
- **The docs say what a held issuer price does to `check_before_buy`** (how-to and both references). The caution on a
  gap after the close, and its max(3 x the limit, 10%) cap, apply only while the reference is frozen since the close
  and still under an hour old. Once it is held, `max_premium` is `unknown`, `reference_held`, at any gap; a deny on an
  old price comes only from a `max_reference_age_s` the caller set.
- **`scripts/receipt-check.mjs` needs `npm ci`.** The receipt guide said it had no dependencies; it imports
  `@noble/hashes` and `@noble/curves` to check Stamp signatures, for a plain receipt too.
- **The pay-per-call guide names both prices.** A pass is 0.01 USDC and the 30-day key 50 USDC: an agent pins the exact
  amount for the route it is buying, and the key is a purchase for a person to confirm. It no longer calls 0.01 the
  only price.
- **Robinhood Chain's one-operator limit, said as it is** (methodology and passport reference). Public nodes of other
  operators exist, and the listing check asks three; what is missing is a second operator confirming the factory's
  events (`rpc_sources: 1`). The docs no longer say no second public RPC is known.
- **The pay-per-call refusals table separates the two short-window answers.** A window refused when the payment is
  read answers 402 with its own reason; only a window that closes by the chain's clock, at the settle stage, carries
  `it has not been taken`.
- **The 30-day key's `how_to_use` says what asking again gets** (coordinator audit, 25.12). The live 402 said the
  claim gets the paid answer again from any address. Asking again never shows the key again: it is `409
  not_received` until the key is confirmed with `X-POS-Key-Received`, and a new key comes only with
  `X-POS-Reissue: 1`. Text only; the route behaves as before.
- **/stats tiles fit in every period** (review of #768). Over 7 days a tile where tiles are narrowest (six a row at
  1280, two a row on a phone) ran past its bottom; tighter lines, no row gap and a smaller spark fit it at 112 px. The
  layout test now measures every period's tiles, not only the one the page opens on, and checks that the values left
  out under the bars on a phone are out of the accessibility tree too.
- **The tab icon is the shield alone on every page** (owner, 01.01.2027). Some pages named only the opaque logo, which
  a browser drew as the shield inside a black square.
- **Two test suites no longer fail on a busy machine.** The visit counter's midnight timer is checked on the test's own clock
  and timer. The landing browser test waits for the page's own state (frames drawn, fonts in, animations ended) instead of
  fixed sleeps, and reads at a reading pace on the hold's own clock. Tests only: the site and the counter are unchanged.
- **The hero card's rows play for every visitor, not only on a fast first load** (coordinator, 25.12). The card played
  its row-by-row reveal only when the deferred script ran before the first paint; on a cold browser, a slow phone or a
  slow line it ran later, and the card then showed no motion at all. It now replays at once inside the boxes the page
  already drew (opacity and transform only, no layout shift), from dimmed, never blank; the comparison and the
  look-alikes play when they come into view, whenever the script ran.
- **A contract the issuer's own factory made is never called a look-alike** (29.12). Tokens that Robinhood's factory made
  and its list does not name were answered as `imitates`, because they carry the issuer's way of naming, beside
  `issuer_factory.created: true`. Being on an issuer's list once is not a ground by itself. The answer is
  `not_listed` and says who made it.
  - One guard (`scripts/stocks/issuers-own.mjs`) for every answer, list and feed, and for the hourly rules.
  - Open cases of such tokens close with `gone_reason` `issuer_made`; nothing is deleted.
  - A token first seen after our record of the factory was last read is not called a look-alike for its naming alone until
    the record reaches it.
  - The track record counts these closes as our errors (`closed_issuers_own` in `/api/history`), apart from other closes.
- **The landing motion browser test holds on a busy or slow machine** (25.12). It failed now and then in a full
  test run and passed alone. Run beside other copies of itself and a CPU load, its "no layout shift" check went red: the
  fonts came in after the first paint and shifted the hero as they swapped in, and that was counted as the card's
  motion. Since the home cut it also needed the page to reach motion.js within the script's young-page window
  (HOLD_MAX_MS from navigation), which a cold browser on a slow runner did not, so the card's rows never played there.
  - the section that plays the card in full opens the landing with motion.js render-blocking, so no paint can come
    before it runs, and motion.js alone reads the page's age from its own first look; the paint timings stay real, and
    the rows are checked against the real first paint;
  - the card's animations are held on their first frame until the fonts are in, read mid-play, then read again at
    every frame until they end; layout shifts count from then, judged by when each came, not when it was reported;
  - each step waits on the thing itself (animations run to their end, drawn frames) instead of a guessed time;
  - a page load may take up to a minute before the test calls it failed, and a failing step names itself.
  motion.js, the page and its animation are unchanged, and every mutation lock on the suite is still caught.
- **A mutation lock no longer goes red because a suite's last lines were lost.** On Linux a Node suite that prints a lot
  and then calls `process.exit()` throws away what the full pipe has not taken yet, and its FAIL line is among the last.
  The harness then said that the line was absent from a mutation the suite had caught. A suite's writes now wait for the
  harness (`scripts/lib/whole-output.mjs`), and nothing the suite starts inherits that. No lock asks for less than before.
- **An MCP call costs its published units however its arguments are written.** The server takes other names for a field
  (`address` for `token`, `amount_usd` for `usd`) and other spellings of a value (`"Base"`, `"100"`, a list in one string),
  but the units were counted from the arguments as sent, so such a call was charged 1 unit instead of its price.
  `simulate_buy` and `check_before_buy` are 10 units, 15 with a wallet; `scan_wallet` 15; `verify_stock_tokens` 1 per ten
  addresses. A caller who used those names on the free minute gets about 6 simulations a minute instead of about 60, which
  is the published price.
- **A mutation run ends with everything it started** (Lead, 25.12: on the CI host a lock's `web-user.sh apply` and the
  `web-user-walk.py` under it were found alive days after their run). `scripts/mutate-lock.mjs` killed a suite on its
  time limit and nothing the suite had started. Each run now starts in a process group of its own
  (`scripts/lib/run-group.mjs`), and the whole group is ended on the run's time limit (SIGTERM, then SIGKILL after a
  grace period), when the suite exits, and when the harness itself gets SIGINT, SIGTERM or SIGHUP. The run's own temp
  directory is removed only once its group is gone, also on a failure or a timeout, and never another run's.
  - A deadline for the whole invocation backs the per-run limits: every run at its full limit plus slack by default,
    `MUTATE_LOCK_TOTAL_MS` to override, never past what a timer can wait (a longer delay would fire at once). On expiry
    the runs in flight are ended, the files restored, and the harness exits 124.
  - A run's output is capped at 16 MiB (`MUTATE_LOCK_MAX_OUTPUT_BYTES`), as spawnSync capped it at 1 MB. A run past the
    cap is ended, group and all, and reported as `overflow`: no verdict, like a timeout, never a catch.
  - Windows dev machines have no process groups: the tree is killed with `taskkill /T /F` on a time limit, the cap, a
    deadline or a signal, only while the suite itself is running (once it has exited its pid may already be someone
    else's), and a Node suite that exits there already takes the children it started with it.
  - Tested by `scripts/mutate-lock-children.test.mjs` (a suite that starts a grandchild and hangs) and held by two new
    locks, `tests/locks/run-group.mutations.json` and `tests/locks/mutate-lock-children.mutations.json`.
- **A payment is no longer taken for a call that our own data already refuses.** A payment sent with a call used to be
  taken first and the call looked at after it, so a few calls were paid for and then refused: an MCP batch with a chain we
  do not serve, `/verify` while an issuer's list was not read, `/api/list` with an unknown hash. There is no refund, so the
  order is now the other way round on every route and tool: the answer is made first, a refusal is sent and the payment is
  left alone, and an answer is the one you get even if a list grows old while the payment settles.
  - `simulate_buy`, `check_before_buy` and `scan_wallet` ask a node or a quote source, and that is not done for a call
    that is not paid for yet. Their first steps are: the token, its verdict, the lists, and whether our node calls of the
    minute are spent. The issuer's list read there is kept for `simulate_buy` and `check_before_buy`, so a list that grows
    old while the payment settles does not fail them. A node or a quote source that fails after that can still fail a paid call; the pass it bought stays
    live for its full time.
  - Over MCP a call whose arguments are wrong, whatever word it names the chain by, is refused before its further units
    are asked for, so a client with one unit left gets the reason and no offer; and a notification, which is never
    answered, takes no payment.
  - A `/verify` batch on a chain served for verify alone is worked out once, not twice.
  - A call refused for what it asked keeps 1 unit of a key or a pass, and one that failed on our side none; over MCP either
    keeps the call's own unit. On the free minute a refused call counts as before.
  - An answer that comes with a 200 and gives nothing takes no payment either: a simulation our own data refuses (a ticker
    that names no single token, a token we do not quote), and a `check_before_buy` that is `unknown` because the issuer's
    list could not be read or does not settle the token yet. A `deny` is an answer and is paid for.
  - Past the free minute, a caller whose payment was not taken has an allowance of refusals that our data had to be looked
    at for: a free minute's worth of units a minute, 1 unit for a failure of ours. After it comes a 429 that says the
    payment was not taken, when to ask again and where a pass is sold. A ticker refused there comes without its candidates,
    and the answer says why.
  - A pass is not sold where the caller's last minute leaves it no room for the call: it gets a 429 with the wait instead.
  - The 402 offer, the prices and what an answered call costs are unchanged.
- **Every reader of logs knows the host's node limit of addresses times blocks** (28.12). The site's code reader and the
  buyers' count ask up to a hundred contracts in one log query. On Robinhood Chain the host's node, which they ask last,
  serves such a query over far fewer blocks, and refuses a wider one in words they did not all know, so the code reader's
  last fallback failed instead of narrowing. Both now start from a window that fits as many contracts as they name
  (`scripts/stocks/logs-limits.mjs`), and `RANGE_REFUSED` (`scripts/stocks/rpc-operators.mjs`) reads that refusal too, also
  when it comes with an HTTP error.
- **One run of the pool sweep has a cap on all its requests** (28.12). A list with one token in it that cannot be read is
  asked again in halves, so many such tokens could make one hourly run send thousands of requests. `RUN_BUDGET.requests`
  counts every request, the text reads and their splitting among them. What the cap cuts is asked by the next run: each
  contract moves up to its first token that was not read, and nothing is held against a token or a contract. Queued tokens
  use at most a part of it, so new pools are still read. The run's summary gives `requests`, and `request_cap` when it was
  reached.
  - One token that cannot be read, first in a window, was taken for a node that is down, run after run, and its contract
    did not move. The sweep now asks for a listed token, and for a second one when the first cannot be read: when the node
    reads one of them, the token that broke goes to the retry queue.
- **A token that burns its gas no longer holds other look-alikes back** (28.12). The pool sweep read the texts of many
  tokens in one Multicall3 call, where each call may take all the gas that is left, so one token whose `symbol()` burns it
  failed the whole list. Such tokens can be made on purpose, and a stream of them outran the cap on requests. The texts are
  now read by a small program that runs inside the `eth_call` itself (`scripts/stocks/text-batch.mjs`; nothing is
  deployed): each token has a gas limit and a limit on the length of its answer, so it fails alone, in the same request. A
  failure under the limit is not taken for "no text": the token is asked once more alone, with all the gas, from a line of
  its own in the retry queue.
  - A queued token is asked less often after a few tries: after 3, 6 and 12 runs. It is still given up, by name, after the
    same day of runs, never dropped without a word.
  - A token whose symbol was read and whose name was not is kept at once only when what was read puts it on the list. On a
    borrowed ticker alone it waits for the read with all the gas, so a long or costly `name()` does not hide a look-alike.
  - The block is asked for once for a list, not once for each read of a part of it.
  - The queue takes at most a third of a run's time as well as of its requests.
- **A text read from a node that lags is not an answer** (28.12). A node address can have several nodes behind it. When the
  one asked for texts was behind the one that gave the head, a new token had no contract there yet, and the sweep took that
  for "no text" and never read it again. A block older than the head the pools were read up to now reads nothing, and an
  address that gives no bytes is asked again. The node's chain id is asked in every run and for every list.
- **`stp-health` says when the node refuses the gas-limited read** (`pool-sweep-reads:<chain>`, 28.12): after one run whose
  every text read fell back to Multicall3 in the daily message, and as an alert after a second.
- **A new look-alike is found from its first pool on every pool contract of Robinhood Chain, not only on Uniswap v4**
  (28.12). The pool sweep read each contract from the chain's first block with one cursor, one contract after another.
  A long history of old Uniswap v3 pools used up every hourly run, so the contracts after it (Aero, Ramses, SushiSwap,
  Up, Uniswap v2) had no turn, and a look-alike whose first pool was on one of them could only be found by the symbol
  search. Every run now reads the newest pools of every contract first. A contract far behind starts that range 16 days
  under the head and catches up. A new pool is seen by the next hourly run while its contract's newest pools are read up
  to the head; a contract with more new pools than a run can read falls behind alone and does not hold the others back.
  - The older pools are read with a guaranteed part of each run and whatever the new ones leave, on every contract. When
    the two ranges meet they are one again. The budget and the deadline of a run are the same, and contracts that stand
    at the same block share one log query, so an hour asks the node about as much as before.
  - The host's node serves a log query only up to so many addresses times blocks: a query for several contracts spans that
    many fewer blocks, and a refusal for size narrows the window instead of counting against a contract
    (`scripts/stocks/logs-limits.mjs`).
  - A copy first met in a newer pool takes the block and the time of an older pool once that one is read; until then the
    time that is known stays.
  - A token the sweep gave up reading is kept by name (`given_up` in the state file), so nobody has to take it for a token
    with no pool.
  - The run's summary says in words how far behind each contract is, for new and for old pools; `stp-health` puts it in
    the daily message, and alerts (`pool-sweep:<chain>`) only when new pools fall behind over hours of runs, or the
    sweep does not run at all while it is switched on.
  - The state file keeps its `cursors` with their old meaning and gains `fresh`, `starts`, `progress` and `given_up`
    (`scripts/stocks/pool-ranges.mjs`); the release before this one reads the new file and goes on from `cursors`.
  - `docs/explanation/methodology.md` says what is read, and when a new pool is seen by the next run.
- **PosGuard testnet anchors check: the clearAnchor simulations are capped per pass** (final review of the PosGuard
  audit fixes, before mainnet). The `posguard:anchors` pass of stp-health simulated `clearAnchor` for every watched
  token at once, so a long watch list could run past the pass's time and call budget. It now simulates at most a fixed
  number of tokens, for about a fixed time, per pass; the tokens left over wait for the next pass in the same state
  file as the log scan position. Until every watched token was simulated in the round the check says "not checked
  (N of M tokens left for the next pass)", never "every anchor holds"; an anchor the round finds not holding is said
  at once, as before.
  - A round starts with the previous round's not-holding tokens, so a fix on chain is seen at its first pass; a token
    anchored during a round joins it; a token whose read keeps failing moves to the back instead of holding up the
    others; a pass that finds nothing left to simulate starts a new round instead of saying "every anchor holds".
  - The pass budgets use a monotonic clock, so a wall-clock step neither cuts a pass short nor lets it run on.
- **PosGuard testnet anchors check: a scan position that cannot be saved is said.** When the state file cannot be
  written, the heartbeat says "scan position not saved" with its path, instead of the pass going on silently and
  starting from the same place every time.
- **`/api/simulate`'s refusals use the free minute like every other refusal** (review of the refusals-before-pay
  change, 26.12). A wallet in the URL, a POST with a query, a body that is not JSON or over its cap, or arguments the
  route cannot read were answered without counting at all, so a client could send them without end. Each now uses one
  unit of the free minute, by the rule every refusal answered before the limit follows: nothing charged to a key,
  nothing counted on a pass, never the pass's 402 and no payment taken. A key the server refuses, or a malformed
  on-behalf-of header sent with a key, is now answered first with its own 401, 403 or 400, as on the other routes;
  before, such a request got the form's refusal. Every other refusal's answer is unchanged.
- **A pass holder's refusal is no longer counted as a free caller's** (same review). When a pass ended between the
  check of a refused `/api/check_before_buy` call and the rate gate, the gate's plain 429 was counted under the free minute in the rate-limit counts
  (`free_refused` in `/api/status/limits` and in the daily message). It is now counted as the pass's refusal
  (`pass_refused`). A key past its minute was and stays the key's. Counting only: who pays and what is answered do not
  change.
- **check_before_buy fails closed on a Robinhood record without the pending multiplier field.** On Robinhood Chain,
  `multiplier_not_pending` holds only when the issuer's record says "none pending" in Robinhood's own word (an empty
  `pendingMultiplier`). A record where the field is missing, null or not a number now answers `unknown` (`no_source`)
  instead of reading as nothing pending. Robinhood's list carries the empty field today, so no answer changes now.
- **One look-alike can no longer stop the wallet scan of a whole chain** (28.12). A look-alike whose `balanceOf` burns all
  the gas it is given failed the batch it was read in, and `/scan`, `/api/scan_wallet` and `scan_wallet` answered
  `node_unavailable` for that chain to everybody. Each balance is now read with its own gas limit. Such a token is counted
  and named as not read, the verdict is then `incomplete`, never `clean`, and everything else in the wallet is judged as
  before.
  - A held token whose `decimals` does not answer leaves its own `amount` null; it failed the scan of that wallet.
  - A scan makes at most four node calls on a chain past those it reserved, whatever they are for, each taken from the
    scans' budget. What they do not reach is named as not read.
  - No call is begun past the scan's time, and none is waited for past it. What was read stands, the rest is named as not
    read.
  - One slip of a node no longer has the chain read in small batches for an hour: the same read is asked again first, and
    a smaller size is kept for two minutes, for an hour only when it is needed again.
- **One hostile contract can no longer stop the count of a chain's look-alike buyers** (28.12). A forged `Transfer` from a
  contract that burns its gas failed the same window in every run. Such a sender is now left out, counted in
  `senders_unchecked`, and the count goes on with everything that was read.
- **What a token did not say is asked again, in fairer turns** (28.12, outside review).
  - A new case whose token broke and had no turn alone in this run waits for the next one. It went into the archive with
    `text_evidence: null` for good.
  - Look-alikes whose `decimals` broke no longer keep the ones never asked out of a run's budget.
  - Asked by plain calls, no bytes to one question while another answered is not taken for "it has none".
  - An address that pools name and that has no contract after a day of runs is no longer in the "given up" alarm. It is
    kept and looked at once a day, so a look-alike made there after its pool is still found; the run says how many wait.
- **A person who opens /verify with nothing to check is sent to the check box on the home page** (site review, 27.12),
  not shown a JSON error. Redirected: only a browser that opens the bare address (no parameter, HTML preferred to
  JSON, no payment, claim, login or key header). `/api/verify` is never redirected.
- **The guides send a reader to xStocks' own products page for its contract addresses** (site review, 27.12), not to
  its documentation home page, which has no such list.
- **The passport says when the issuer gave no multiplier for a token** (site review, 27.12). Before, the line was left out,
  as for a token with nothing to say. Only for Coinbase and Robinhood, whose lists carry multipliers.
- **`human_question` says that Base's sequencer is down, or came back up less than an hour ago, whenever the check read
  that.** It said so only when a rule was left unknown for it; now also when every such rule was already unread for
  another reason, and then it adds that no new check can pass until that is over. No decision, code, action or rule
  changed.
- **/stats calls them "probes" everywhere** (site audit, 24.12). The Agents view that hides clients whose name says
  probe, health, catalog, registry and the like reads "Without probes", and its notes, hover lines and empty states say
  the same. The page test now fails if the old word appears anywhere in the rendered page, attributes included, and the
  sitemap test reads every served page for it, not only titles and descriptions.
- **Every value under a /stats chart reaches a screen reader on a phone** (site audit, 24.12). With 11 bars or more
  every other value is still left out of sight, but clipped in place instead of `visibility: hidden`, which had taken
  those values out of the accessibility tree. The browser test reads the tree itself.
- **The 7-day People tile on /stats no longer spills out of its box** at 390 and 1280 px (site audit, 24.12). The
  7-day difference is whole or short from 10 up ("+891", "+1.2k") with the exact one in its title, and reads "a day vs
  7 before", so it keeps to one line. The layout test now also runs at 360 px.
- **The /stats "?" opens on the screen on a narrow phone.** At 360 px its button wraps to the left edge, and the text,
  hung from the button's right edge, opened past the screen's left; on a phone it now hangs from the header's edge.
- **The "Pricing in the footer" lock checks the footer again.** The footer check in the /pricing test runs before any
  server starts, so taking Pricing out of the footer fails that check instead of only stopping the server, and the
  lock breaks the link four ways.
- **The terminal's card shows every value.** On a wide screen a long note made the card's rows wider than the card, so
  the issuer, the prices and the rest of the values were cut off at its right edge. Rows now keep to the card and a long
  value wraps. Phones already wrapped.
- The terminal opens a symbol typed in full (TSLAc) on Enter; a ticker two issuers share still lists both. While it looks something up, the earlier card is not left standing as the answer.
- The home page keeps the room of the terminal's list from the first paint, so the blocks under it no longer move down when the list arrives.
- A link to a token or a search lands at the terminal on a phone too, though the blocks above it grow after the page opens.
- **GeckoTerminal is credited wherever its prices show.** The price tape on the home page has its own credit line,
  and the terminal keeps its line on every view.
- **The terminal's amount field comes back by itself** after a failed load, without a restart.
- /desk: a source that asks to be left alone for longer than the run waits is not asked again until the next run.
- **The largest gaps say when the issuer's price is too old.** A gap measured against a price the token's own page calls
  too old to rely on is marked on the home page's price tape and terminal and in the
  `list_largest_gaps` MCP text, and ranks below every gap against a current price. `/api/overview` rows carry
  `reference_updated_at` and `reference_held`.
- **The terminal holds still while it checks** (owner, 01.01.2027). A new token or amount shows placeholders in the
  shape of the answer, and the page under the terminal does not move up and back. Nothing of the last token's or
  amount's answer is read while the next one is on its way.
- A check with no answer after 6 seconds says so and offers to try again; after 30 seconds it is given up on.
- A refused or failed check of a new amount no longer shows the last amount's answer under it: whose token it is
  stays, and the price waits.
- **One token that burns its gas no longer voids what the others in a list said of themselves** (28.12). After the pool
  sweep, the other readers of strangers' tokens use the same gas-limited read (`scripts/stocks/text-read-all.mjs`): the
  symbol sweep, the `text_evidence` of new cases, and the look-alikes' decimals for `/tokenlist-impostors.json`. Each asked
  its whole list in one Multicall3 call, where one such token failed every other.
  - A token that breaks among the others is asked once more alone, with all the gas. One that still breaks is "not read": it
    is counted and named in the journal, never written as a token with no text. The symbol sweep and the decimals ask it
    again in later runs, those that waited longest first.
  - The symbol sweep reads every find; it read the first three hundred and left the rest without a word.
  - A new case whose token's `symbol()` or `name()` could not be read goes in with `text_evidence: null`. A `null` inside the
    evidence now means that the contract refused the call with all the gas a node gives.

### Security
- **An unknown chain is refused before the limit on every route that checks one** (audit of the chain checks, 25.12).
  `/api/check_before_buy` answered an unknown chain through its one-unit refusal, which runs the rate gate first: a
  partner key was charged, a pass holder's minute was counted, and a client past its free minute was shown the pass's
  402, whose payment bought a pass before the 400. It now follows the rule `/verify` follows since 23.12: the same 400,
  words, fix line and headers, nothing charged to a key, nothing counted on a pass, never a 402 and no payment taken;
  without either it uses its unit of the free minute as before. Its other refusals still cost their unit.
  `/api/history/registry` with a `date` and no chain is refused before the limit too.
- **A `/verify` batch's refusals use the free minute like every other refusal** (outside review, 25.12). An unknown
  chain, an empty list, a malformed address, `address` beside `addresses` or too many addresses were answered before the
  limit without counting at all, so a client could send bad batches without end. Each now uses one unit of the free
  minute, still with nothing charged to a key or counted on a pass and never a 402; a client that sends only bad
  requests runs out of its minute and is still answered the 400. A key the server refuses is answered with its own 401
  or 403 first, with the reason and `key_status` in the body as the big batch already gave them, for a batch of any
  size.
- **Guard 0.7.2: a `200` with no verdict in it is an outage, not an answer** (review, 26.12). A captive portal's or a
  proxy's page, a body cut short, an empty body, JSON `null`, or a content-type that is missing or not JSON (headers
  given as a plain object included) now comes back `unknown` with the new `reason_code: no_verdict` (action
  `ask_again_later`, in the closed `REASON_CODES`). It takes the same path as proofofstock.com unreachable: refused by
  default, let through only with `failOpen`, and then the reason says no verdict was read and the journal marks it
  `fail_open`. The reason names only `text/html`, `text/plain` or `missing`, otherwise "another type", never the
  content-type as sent. This is hardening against broken middleboxes, not a fix against an attacker: whoever can serve a
  verdict as `text/plain` can serve it as JSON. A verdict served under another content-type used to be read; the other
  cases were already refused by default but coded `registry_unavailable`.
  - JSON that was read but is not a verdict stays `malformed`, never bought, `failOpen` or not (08.12): no true-or-false
    `listed`, JSON `false`, `0`, `""`, `true`, a number or a string, an answer about another address, and now an answer
    about another chain than the one asked (its `chain`, or a registry of another chain in `registries_checked`), single
    or in a batch.
  - The Base prefix rule still comes first: a Base address without the issuer's form is refused with `prefix_mismatch`
    even when the answer carried no verdict and `failOpen` is set.
- **Known limits, guard 0.7.2 (no verdict):** with `failOpen` set, whoever stands between the agent and
  proofofstock.com can turn a check into `no_verdict` and so let a buy through, as they always could by making an
  outage; it is marked, never silent. A response object without headers (a hand-made `fetchImpl` stub) is not held to
  the content-type; every real fetch has them.
- **PosGuard (on-chain, testnet code): a new identity waits a day after its anchor** (owner, 25.12, after the audit of
  PosGuard). A listed token reads `NEW_IDENTITY` (flag 128) until `IDENTITY_COOLDOWN` (24 hours) after its stored
  anchor was written: a token the pinned issuer factory created, a Robinhood id remapped to a new token, or a dShare
  Dinari started listing, while it stays listed, waits a day in which a halter can halt it. New `anchorDinari(token)`
  (anyone may call) gives a dShare its first-seen time; an unanchored dShare stays `NEW_IDENTITY`. Anchoring again
  never moves a proven token's time, nor replaces an anchor whose read failed.
  - New `clearAnchor(token)` (anyone may call) deletes an anchor whose proof definitely stopped holding (the issuer's
    own read answered "no"; never on an outage or too little gas). A token that comes back after a clear waits again.
  - **Known limit:** until someone clears it, an anchor keeps its time while its token is hidden, so a key that anchors
    a token and hides it at once can bring it back acquirable a day later. The testnet health check alerts on an
    anchored token that is not listed (`posguard:anchors`), and the operations guide says who clears it.
- **PosGuard: Dinari's dShare beacon is pinned and watched like Robinhood's.** dShares are beacon proxies whose
  beacon one account can upgrade. The beacon is now a constructor pin (`DSHARE_BEACON`), which must be the one
  Dinari's factory names (`getDShareBeacon()`). New code behind it reads `CODE_CHANGED` for `CODE_COOLDOWN`, and so
  does every dShare while the factory names another beacon or cannot be read. `noteImplementation` takes the issuer
  (1 or 3); the code watch is read through `codeWatch(issuer)` and its events name the issuer.
- **GuardedVault example: its limits match its paths (ERC-4626).** `maxWithdraw` and `maxRedeem` answer 0 while the
  issuer pauses the stock, stops the vault sending it, or the stock's identity cannot be read; a halt or a stale beat
  never zeroes them. `maxDeposit` and `maxMint` also answer 0 when the issuer's rule stops the vault receiving the
  stock.
- **No request that can only be refused is paid for, and refusals still use the caller's minute** (follow-up of the
  chain audit, 26.12).
  - `/api/check_before_buy`: a refusal that is not about the chain (a wallet in the URL, `signed` or `nonce`, a POST
    with a query or a body that is not JSON or too large, a malformed token, `usd` or policy field, an unknown argument)
    went through the rate gate: a client past its free minute was shown the pass's 402, and a payment sent with it
    bought a pass before the 400. It is now answered with its own refusal past the free minute too, and a payment sent
    with it is never taken. It still costs its 1 unit: a key is charged it, a pass holder's minute counts it, and
    without either it uses the free minute while room is left there.
  - On `/verify`, a malformed `signed` or `nonce` (or either one asked of a server that does not sign); on
    `/api/history/registry`, a `date` that is not a real day; on `/api/history/cases`, a `since` or `until` that is not
    an ISO time or an unknown `event`; on `/api/history/pools`, the same for `since` and `event`; on `/api/archive/at`, a
    `date` that is not a real day or has not begun: each is refused before the limit, with the same words, by the rule
    every such refusal follows: never a 402, no payment, nothing charged to a key or counted on a pass, one unit of the
    free minute otherwise.
  - Case events older than the free window asked with no key are answered their 403 before the limit as well: a client
    past its free minute is no longer sold a pass that cannot open them.
  - A malformed query to `/api/history/series` uses one unit of the free minute; it was free to send without end.
  - MCP: arguments `check_before_buy`'s or `simulate_buy`'s own reading refuses where the schema does not (`usd` with
    more than 2 decimals, a policy field out of its range or kind) are refused with `-32602` before a payment held with
    the call is taken, as schema refusals already were, instead of an error result after the payment.
  - Known limit: a ticker `check_before_buy` cannot resolve to one issuer-listed token (`ticker_not_exact`,
    `ticker_ambiguous`) is read against the list after the limit, so it still costs the call's full units of the free
    minute; the contract address avoids it. A payment sent with it is not taken.

## [0.12.0] - 2026-12-24

### Added
- **Every not-listed answer says what it covers.** `checked_issuers` (the issuers of the lists that answer read, beside `registries_checked`) and, when the token is not listed, `coverage_note`: "Not on the issuer lists we check for Base (Coinbase, Dinari). A token from another issuer is not covered; this alone does not mean it is fake." On `/verify` (single, batch, receipt), `/api/passport` (schema v0.7.0, optional fields), `/api/find`, the verdict inside `simulate_buy` and `check_before_buy` (its evidence), and the words of the MCP tools. The list is built from the registries read, so a co-issuer list not read lately is left out and named. A look-alike keeps its own sentence ("looks like X, not X"). `listed` and `decision` do not change. The landing's FAQ answer says the same.
- **How many of the counted programs ran a check** (owner, 11.12). Most MCP traffic only connects and lists the tools, so the "AI, bots" count says more than use. `GET /api/status/agents` now also gives `count_called_check`: of those programs, the ones that called a check tool over MCP (`verify_stock_tokens`, `get_stock_passport`, `check_before_buy`, `simulate_buy`) or a check route (`/verify`, `/api/passport`, `/api/check_before_buy`, `/api/simulate`), with `called_check_since`, `called_check_days`, `called_check_at_least` and `called_check_definition`; `null` with `called_check_reason` ("counting since <date>") until its first day is over. Same buckets, key, window and exclusions as the agents count, one more file a day (`docs/legal.md` says so). The front card's agents tile shows it only in its title and the hidden line a screen reader reads; the number on screen is unchanged. New fields: a minor change. Mutation locks: `tests/locks/agents-called-check`, `agents-called-check-counter`, `trust-strip-called-check`.
- **The host notices when simulate_buy stops working** (owner, 05.12: it broke several times in a week, a crash on `chain=constructor` among them, and only the analytics, read by hand, showed it). Three watches, each told through the host's bot:
  - `stp-health` asks simulate_buy (one deep token per chain) and one check_before_buy every 15 minutes, paced, with a partner key of its own from an EnvironmentFile, and holds each answer to its documented shape: `quoted` with tokens out and a sell-back read, or `checked` with an `unknown` whose reason is in the enum, or a decision made of its rules. A 5xx, a body that is not JSON, a timeout or a value outside the enums is a failure; two runs in a row are an alert, cleared by the first run that passes. It also records whether each quote source's line (aerodrome, kyberswap) answered, and a line silent for an outage two runs in a row is an alert of its own, as is the deep token left unquoted while its lines answer. Its requests follow no redirect, and a state file it cannot write is an alert too. Its messages and journal line carry call names and reason codes only (`scripts/stocks/simulate-probe.mjs`).
  - The site counts every uncaught exception and 5xx that `/api/simulate`, `/api/check_before_buy`, their MCP tools and the `/mcp` endpoint serve (`GET /api/status/faults`, counts only); `stp-health` tells the first one at once and clears after an hour without one. The two 503s the site gives on purpose, with `Retry-After`, are counted apart and not alerted.
  - `live-invariants.mjs` runs daily on the host (`stp-invariants.timer`) against the site itself, with `--alert`: a broken invariant, or more than a fifth of a chain's tokens without an answer, is told and cleared by the next clean run. The key may now also come from `STP_PROBE_KEY`, and is sent only over https or to the host itself. Each request has 30 s and the run 100 minutes; tokens it did not reach count as unanswered. The chain's nodes failing often (`nodes_failing_often`) is told too, on `invariants:<chain>:nodes`.
- **The live invariants count what could not be said** (05.12). `scripts/stocks/live-invariants.mjs` counts unknown
  answers by part and reason (`quote:rpc_unavailable`, `simulation:estimate_disagrees`), aggregates only, and a chain
  whose nodes failed often (`rpc_unavailable`, `estimate_disagrees`, `block_unavailable` on at least 3 tokens and a tenth
  of those answered) carries the alert `nodes_failing_often` and exits 3.
- **/stats: the network each caller came from** (owner, 08.12: "who are the unnamed ones?"). Under each name in "Who called a tool", "(no name)" included, the owners of the networks its agents called from: the ASN and its name ("AS64500 EXAMPLE-CLOUD"), counted in agents. Looked up from the address in memory, from a local public-domain table (`apps/stocks-asn.mjs`, put on the host with `scripts/stocks/asn-db.mjs`); an MCP row now keeps that label as `net`, and never the address. When the day shown is today, each caller's addresses are listed too (owner: "the panel is only for me"), from the server's memory only: held for the UTC day, gone at midnight and on restart, never written to a file, log or backup. `docs/legal.md` says what is kept and what is only held.
- **Look-alikes named with the stock's ticker in both fields, and found from the chain's own pools** (owner, 08.12). Another public token scanner catalogued NVDA copies on Robinhood Chain that we left unflagged. One was named `NVDA` with the symbol `NVDA`: the rule graded that a borrowed ticker, which is never published. A new strong kind, `name_and_symbol`, makes a token an impostor when both its name and its symbol are the same listed stock's ticker or company name (letters and digits only, the corporate ending dropped, a Cyrillic or Greek letter drawn like a Latin one read as that letter). The name must be three characters or more, and one field alone stays a borrowed ticker. A name that is only the ticker counts only for a distinctive ticker, four characters or more and not an ordinary word, so `Coin`/`COIN`, `Hood`/`HOOD`, `Meta`/`META` and `GME`/`GME` stay unpublished (pre-merge audit). The other copy, `NVIDIA` with `NVDA`, already matched `registry_name`, but no source of ours had seen it: it launched through a Uniswap v4 hook with one small pool, had no DexScreener pair, and sat beyond every GeckoTerminal search page we read. A pool sweep (`scripts/stocks/pool-sweep.mjs`) now reads every pool-creation event of the chain's v4 PoolManager and pool factories with `eth_getLogs`, reads each new token's symbol and name on the chain, and hands the ones that resemble a listed token to the same rule. It runs every hour on Robinhood Chain from a cursor per pool contract, with a budget per run. On Base the public node refuses `eth_getLogs`, so the sweep runs there only with a node that serves logs (`POS_POOL_SWEEP_BASE=1`, `STP_RPC_BASE`). A co-issuer's own token is still never published as a copy, whatever kind its flag carries; its case goes through the one publication gate for a look-alike claim, like every other case. A pool sweep that cannot start, or a pool contract that fails without moving its cursor, is an ALARM line in the journal; a token whose text breaks a read is read around and counted, never blocking its window. The case archive's rule version is `impostor-strong-v4`. A test holds every surface (the list, the denylist, /verify, the report, the page, the Bankr skill, the schema) to one list of the strong kinds. Mutation locks: `tests/locks/impostor-name-and-symbol`, `pool-sweep`, `pool-sweep-list`, `co-issuer-never-impostor`.
- **/stats: "Product, per week"** (owner, 08.12: stop judging by visits). Four numbers at the top of the private dashboard, each for the last 7 full UTC days against the 7 before, with an eight-week line: calling apps (distinct apps that called the API or an MCP tool; browsers, crawlers, our own checks and named scanners are not apps), the warning share of the answers they got from verify, passport, check_before_buy and simulate_buy (DENY or not listed, UNKNOWN, impostor, held or paused, stale list, premium over the limit), sites that embedded the badge (hosts, not views: the CDN caches it for hours), and wallets that paid the x402 payee at least the pass price in USDC on Base, read from the chain's Transfer logs only where passes are sold, less our own (`STP_STATS_OWN_WALLETS`). An app label is written only for a known client or one sent by two visitors that day, else "other", so a label cannot tie one caller's days together; a page at a bare IP address is no embedding site. Lists below: the top ten apps, warnings by class, the embedding hosts and the paying wallets, shortened. For this the counter's `mcp` and `api` rows carry an `app` label and the `verdicts` of their answers, and a new `embed` row keeps the host of a page that loaded the badge, once a day (`docs/legal.md` "What we count", `deployment/STATS.md` "Product, per week"). `/api/check_before_buy` and `/api/simulate` now leave an `api` row like the other data routes.
- **Who bought the fake** (owner, 08.12). For each look-alike on the list that trades in a DEX pool, how many distinct wallets bought it and how many dollars they paid, read from the chain every hour by a companion step of the impostor run (`scripts/stocks/impostor-buyers.mjs`): the look-alikes' own Transfer logs, then the receipt of each transaction where a pool (a contract whose `token0()`/`token1()` name the look-alike and that one of the chain's known factories names for the pair, or the Uniswap v4 PoolManager in a transaction with exactly one v4 swap) sent it out and was paid in the same transaction. The buyer is the wallet that ends the transaction holding it, so a router or aggregator is never counted; the deployer's own buys are left out, while bots, wash trades and MEV count (the page says so); a sell, a transfer, a mint and a liquidity withdrawal are not buys. Dollars: stables at $1, WETH and native ETH at the run's ETH price. Incremental, with a cursor per look-alike, a budget per run that the first runs spend on the backfill, every node of the chain tried in turn, and a window committed whole or not at all, so a failed node keeps the last good numbers. `/api/impostors` gains `buyers`, `buys`, `usd_spent`, `first_buy_at`, `last_buy_at` and `buys_complete` per item and a `bought` total per chain, summed by the server over the look-alikes it publishes (with `buyers_distinct`); `/impostors` shows a "Bought by" column, the totals of the chains read under the title, a "Most bought" order (`?sort=money`) and the sentence "N wallets bought this fake for $X" in the case file and on the case's preview picture. No buyer, pool or deployer address is published anywhere: buyers are told apart by a keyed hash kept only in the collector's private state, `/var/lib/stp-impostor-buyers/<chain>` (0700), which `stp-web` and the Telegram bot cannot see. Each run reads the issuer's list and the chain's co-issuer lists first and skips, and forgets, any token they name, so a token listed since the look-alike list was built is never read; with a list unreadable, nothing is read (docs/legal.md, What we count).
- **Server tab on /stats** (owner, 08.12, "the site feels sluggish"). The server now times itself: per route group per day the count, p50/p95/p99/max and answers over one second; outside calls by host to the first byte, with HTTP errors, timeouts and network errors; each background refresh job; event-loop lag, CPU of the service's cgroup and its throttling, memory; hits and misses of the page caches. Kept in memory and written once every five minutes to one small file per day (`server-YYYY-MM-DD.json` next to the analytics files, thirty days), with no address, user agent or query string. HTML and JSON answers carry a `Server-Timing` header with the time spent in the app (`apps/stocks-server-timings.mjs`, `docs/legal.md`, `deployment/STATS.md`).
- **Front page: the terminal is short until it is used** (owner, 08.12). It is served with its title bar and chain tabs, one line and the prompt; a focus, a press, the first command or a chip opens it to its full height, once, and it stays open. The page follows the growth while the window's top is clear of the site bar, so the prompt or the chip that opened it stays under the pointer; a reader who asked for less motion gets the open window at once. The running strip now stands above the terminal and has no label of its own: the strip is named "On-chain price vs the issuer's" for a pointer and a screen reader, and every item says its token and its chain in full. The "try" chips moved from the hero to right under the terminal. Held by `apps/landing-terminal.test.mjs` and three mutation locks.
- **One page per share: `/token/<TICKER>`** (owner, 08.12, for answer engines). `/token/NVDA` gathers every version of the share an issuer lists, on every chain we read (Coinbase on Base, Robinhood and Ondo on Robinhood Chain, matched by ticker and widened by ISIN): its symbol, issuer, chain, full contract, our verdict (issuer-listed, paused by the issuer, or held while the chain does not back the listing), the issuer's price with its age, the chain's price and the gap from a current reading only, and a link to its passport. Then the look-alikes we flagged for that share (by contract and what it copies, never their own names, never a deployer) and how to check a token before buying it. Server-rendered and readable with no script; the first paragraph answers "which tokens are real and what are their contracts" in one sentence per version, and the JSON-LD carries a FAQPage of the same questions and answers the page shows, a breadcrumb and `dateModified`. Any case or an issuer's symbol (`/token/nvdac`) moves to the ticker in capitals; a ticker no issuer lists is a 404 that points to the search and the nearest listed ticker; with no issuer list read lately it is a 503, never a 404. Built from memory and cached like /now. The sitemap lists one such page per listed share beside the passports, the passport card, an exact search and an Impostor Report case link to it, an unknown word keeps its suggestions for 30 s in a bounded map, and `llms.txt` gains "Example questions": eight questions with the URL or MCP call that answers each, and no live value in the file.
- **The Impostor Report: `/impostors`** (owner, 08.12). The look-alike list as one page to open, share and cite: a masthead with its date, four figures (on the list, flagged in the last 7 days, stocks imitated, the most copied), a ranked table that fits one screen (newest, or by reach: the most copied stocks first), Base and Robinhood Chain tabs, the methodology in numbered notes and a line to cite it by. `?token=0x…` opens one case: the look-alike beside the issuer's own token, its contract, what it copies, how many others its deployer made (a count; the deployer is not published) and when it was first seen. Post on X (with cashtags of the stocks copied), Telegram, copy link and the device's own share sheet. Each page and each case has its own link preview, a 1200 by 630 picture the server draws from the same rows (`apps/stocks-impostor-card.mjs`, `apps/stocks-png.mjs`: a background and a glyph atlas in the site's own typefaces, made once by `scripts/og/impostor-assets.mjs`; no image library). A look-alike's own symbol and name are shown only as marked data in the table and the case, never in a title, a description, a share text or a picture. Linked from the landing's footer and look-alike board, llms.txt and the sitemap. Only what `/api/impostors` already publishes; no new collector.
- **The Telegram bot counts its own use** (owner, 08.12). Per UTC day: messages answered by kind (address, ticker or search, `/check`, `/start`, help, unreadable, paced) and distinct chats, plus distinct chats over 30 days. A chat is stored only as a 16-hex HMAC-SHA256 of its id under a per-install salt (0600, in the bot's state directory); never the id, the text or a name. Hashes are dropped after 30 days, counts after 400. The owner sees them on `/stats` (checks today, 7 and 30 days; distinct chats a day and over 30 days; the split by kind; "counting since <date>" until there is data), from a counts-only summary the bot writes to its own directory; stp-web cannot see the bot's state directory with the hashes. The same numbers on the host: `sudo -u pos node scripts/stocks/tg-bot-usage.mjs`. [What we count](docs/legal.md#what-we-count) says so.
- **A deploy restarts the long-running units, not only the site** (owner, 08.12). Once stp-web is healthy, `scripts/long-running.sh` restarts every Type=simple unit with no timer that runs from `/opt/stp/current` (today stp-tg-bot, which had kept a pruned release for five days). A unit not installed or not enabled is skipped with a line; one that does not start is reported with `!!!` and the deploy exits 5, without rolling the site back. `--status` shows the release each unit's process runs from and marks a stale one.
- **Front page: "How it works"** (owner, 08.12). A picture of sample requests going from who asks (an AI agent, a trading bot, a wallet app), along a rail through our four checks, to allow, deny or unknown, with Passport, Guard and Buy cards below. The drawing is static markup; `flow.js` adds moving dots on transform and opacity only, never with `prefers-reduced-motion`, a hidden tab or the picture off screen. Every sample reason is a real code of `check_before_buy` at the check that gives it. Labelled a sample; no figure in it.
- **Front page: "What a real dry run means"** (owner, 08.12). One positioning line right under the headline, the same words in the page description and at the top of llms.txt: "Others tell you what a token is. We dry-run the trade before you sign it.", with what stands behind it in one sentence. Then four points on what `simulate_buy` does and does not do, a table of an estimate from a formula against a run on chain, and "Proof in every answer": the block, its hash and the command that reads the issuer's list again. Below them, a side-by-side of one question, 100 USD of NVDAc on Base: what an identity check typically returns (listed, issuer, sometimes a reference price; no service is named) against our own live answer, asked by the server about every 10 minutes under its own client key, never by the visitor's browser and never per page view; a pool too thin for the size is shown as that, an answer that could not be given shows its reason, and an example older than 30 minutes or failed is left out, not replaced by a stale one: a plain list of the answer's fields stands in its place. `STP_LANDING_EXAMPLE=0` turns the example off. `/compare-card` is the same side-by-side alone on a 1200×675 page, not indexed, and `scripts/og/render-card.sh` photographs it to a file outside the repository. Each sentence on the page is held to the code by `apps/landing-dry-run.test.mjs`.
- **One-click install of the MCP server** (owner, 08.12): Add to Cursor, Add to VS Code (and Insiders) and Add to LM Studio in the front page's connect card, README, docs/README and the connect tutorial, in each vendor's documented link format, under the name `proofofstock`. The site fills them from the same public URL as the rest of the card, so another host hands out its own address. Claude and ChatGPT document no such link and keep their copy steps.
- **The registry entry is named where people look** (08.12): the connect card, llms.txt, docs/README and README say the server is listed in the official MCP registry, with the search that finds it.
- **What an agent finds on its own** (owner, 08.12): `/.well-known/mcp.json` (the endpoint, transport, tools, the registry entry by its own address, Glama, OpenAPI and status; our own file, which says no spec defines it) and `/server.json` as published to the registry. llms.txt opens with who it is for, then the MCP endpoint, our registry entry by its own address (one GET returns it; the search is kept beside it), the discovery file, OpenAPI, live status, the paid pass and the proofs. `apps/agent-eye.test.mjs` starts at the front page with GET only, follows only links we publish, and must reach the registry entry, the MCP endpoint, OpenAPI and status with no broken link on the way; a lock holds it. No `/.well-known/x402`: the x402 specification defines no well-known path (discovery there is the Bazaar extension through a facilitator), and x402scan, which documents one as a fallback, reads `/openapi.json` first.
- **How many AI agents used it in the last 30 days**, on the front page under "Ask it from your agent" and at `GET /api/status/agents` (owner, 08.12). An agent is a program that called the MCP server or the API (not a browser), counted once per address and user agent over the window; catalogues and scanners count, our own monitors and tests do not (the counter's own-traffic rules, now naming every program of ours). The number and its time come from the live server (`apps/stocks-agent-count.mjs`): only a 20-bit bucket of a keyed hash, with a key made on the host, one file a day, kept 30 days, so without that key the files name no caller (the key-holder can test one given address, and `docs/legal.md` says so); the count is estimated from the buckets filled. An IPv6 address counts by its /48, whatever its spelling (a zone id, a dotted tail); a mapped or NAT64 address counts as the IPv4 address it carries. With no store, a dash and the reason. `/api/status` itself stays per chain.
- **Aerodrome's line quotes Slipstream V3** (15.12). The recorder's second Base factory (`aero`, `0x9cb2…7a76`), where
  the stock tokens' deepest Aerodrome pools now sit, is Aerodrome's own Slipstream V3, not a fork as the 28.11 note
  said. Its quoter is a Metaquoter that quotes by pool. It is pinned with its SwapRouter (both exact matches on
  Sourcify). The pairing is proved per pool at the quote's block: the Router's `factory()`, the factory's `getPool` and
  the pool's own `factory()` must agree, or that pool, or for the Router the whole deployment, quotes nothing
  (`quoter_mismatch`). Aerodrome's line now answers the better of the two deployments. A V3 route is named
  `aerodrome-v3-cl-<spacing>`, and its buy, sell-back, dry run and sell leg all go through V3's own router.
  `pool_not_drained_24h` judges that pool by its own life.
- `quote.gas.basis` gains `not_estimated`: the Metaquoter gives no gas estimate, and none is made up (`units` and `usd` null).
- **Our own visit counter tells AI-assistant traffic apart** (owner, 18.12). A page load now keeps two labels, each
  from a closed list and the same for everyone who sends it: `src`, the link's `utm_source` as a short label
  (`chatgpt`, `perplexity`, `claude`, `gemini`, `bing`...; `other` for any value off the list), and for a bot, `bot`,
  its crawler's name from the tokens its vendor publishes (`gptbot`, `claudebot`, `perplexitybot`, `googlebot`...;
  `other` otherwise). Never the rest of the query, never the user agent, no new per-visitor field. An assistant's own
  site as the Referer host is named with the same labels when the counts are read. The owner's `/stats` gains
  "AI assistants, per week": AI referrals and AI crawlers, each with its eight-week line. `docs/legal.md` "What we
  count" says so.
- **Answer codes.** Every answer that decides about a token, and every error, carries a machine-readable `code` and the `action` it asks of the agent (`buy_ok`, `do_not_buy`, `ask_again_later`, `do_not_pay_again`, `buy_pass`, `fix_arguments`, one per code), from closed lists (`issuer_listed`, `list_stale`, `imitates`, `not_listed`, `cannot_tell`, `bad_arguments`, `not_found`, `refused`, `rate_limited`, `unavailable`, `payment_unknown`, `pass_no_credits`): `code` in the HTTP body and on each `/verify` batch result, `structuredContent.code` on an MCP tool result (an error result too), `error.data.code` on a JSON-RPC error. The list is in docs/reference/tools.md (Answer codes) and the passport schema. An MCP error's sentence is chosen from its code, not from the service's words.
- A payment of unknown outcome answers `code: "payment_unknown"` with a `request_id` of ours, and says: do not pay again; send the same request after 30 s or check `GET /api/pass`; if it stays unknown, write to hello@proofofstock.com with the request id. It no longer asks for an authorization nonce.
- **Every verdict expires and names the code it was about** (self-audit, 10.12: an agent got ALLOW and bought minutes
  later, while in between the proxy could be upgraded or the issuer could delist). `/verify` (one address, a batch and
  its receipt), `/api/passport`, `verify_stock_tokens`, `get_stock_passport`, `simulate_buy`'s `verdict` and
  `check_before_buy` gain `valid_until`, `checked_block`, `code_fingerprint` and `code_fingerprint_status`. `valid_until` is the earliest of five
  minutes ahead, the end of the issuer list's freshness and the end of the code reading's; in `check_before_buy` it is
  also cut to the quote's life, and a batch carries the earliest of its results. `code_fingerprint` is keccak256 of the
  token's runtime code and, for a proxy, the slot that names its target (EIP-1967, its beacon, EIP-1822 or the legacy
  OpenZeppelin slot), the implementation and keccak256 of that code, read at `checked_block`; code that can delegate
  through no slot followed here is `proxy: "unknown"`, and its fingerprint covers the proxy only. `null` for a token on
  no list or with no fresh reading; `code_fingerprint_status` (`read`, `unavailable`, `off`) says which, and
  `check_before_buy`'s `code_fingerprint_note` tells the agent to read `eth_getCode` itself or check again right before
  signing. A receipt carries them inside its hash.
  The MCP tool descriptions and [Re-check before you sign](docs/how-to/re-check-before-signing.md) give the one-call
  check an agent makes before signing. Nothing else in an answer changes.
  - The reads (`apps/code-reader.mjs`): every refresh, per chain, one head and one JSON-RPC batch of the four proxy
    slots of each listed token that can delegate and every known beacon's `implementation()`, at one block, from the node `simulate_buy` asks, taking one of its node answers
    (`STP_NODE_ANSWERS_PER_MIN`); code is read once per chain and address; a call that answers an error, or a head that goes back, fails the cycle and keeps the last reading. `STP_CODE_FINGERPRINT=off` turns it off.
- **The issuer's pause of every feature, read from Base** (owner, 08.12). The B20 reader now reads `isPaused(feature)` for each of B20's `PausableFeature` values (TRANSFER 0, MINT 1, BURN 2, SEIZE 3, in the enum order of docs.base.org, checked on chain), on both RPCs at the agreed block. The passport's `transfers.pause` gains `features`, `issuer_paused`, `features_block` and `features_source`, and the note `issuer_paused`. `simulate_buy` refuses a token whose issuer has paused MINT or BURN on chain with its own reason, `issuer_paused`; `check_before_buy` denies it. TRANSFER stays `transfers_paused`; SEIZE is shown and refuses nothing. A feature that was not read leaves the token `unknown` (undecodable), never open; a MINT pause is an alert of its own (`feature_paused`).
- **Chainlink's Coinbase stock feeds on the passport** (owner, 08.12). For a Base token the passport gains `oracles`: each Chainlink feed of its stock, read by the same reader at the same block and agreed by both RPCs, with its kind in words (`nav`: Coinbase's own NAV price; `ref_price`: Chainlink's reference price; `smoothed_24_7`: a smoothed price that runs around the clock), what its price is per (the token, or unsettled), its price, age and round. A feed is priced only when its description, decimals and round check out, else it says why. A NAV feed is compared only with a NAV reference, as it is: nothing is multiplied by the token's `multiplier`, and the comparison says so (`multiplier_applied: false`); the other kinds are compared with nothing. No verdict reads a feed. A feed whose own round is older than its kind allows (four days for `nav` and `ref_price`, a day and an hour for `smoothed_24_7`) or is dated ahead of the clock is `feed_stale`: no price and no comparison, its age still shown (pre-merge audit, 09.12).
- **No price while Base's sequencer is not up** (owner, 08.12). The reader also reads Chainlink's L2 sequencer uptime feed on Base. While the sequencer is down, within an hour after it came back up, or its state was not read, `simulate_buy` compares no price with the limit (`premium_check.within_refused: "sequencer_not_up"`, `context.sequencer` says the state), `check_before_buy` turns `max_premium`, `max_reference_age` and `max_price_impact` that held into `unknown` with that reason (one that failed still fails), and the passport adds the note `sequencer_not_up`. On Base an answer with no sequencer to read (a server with no reader, or a context without the field) is `unknown` / `not_read`, never up: no comparison in `simulate_buy`, and the price rules that held are unknown in `check_before_buy` (pre-merge audit, 09.12).
- **The guard reads Base itself, 0.5.0** (owner, 08.12). Before allowing a listed token on Base, `@proofofstock/guard` reads from a Base node (`rpcUrl`, default `https://mainnet.base.org`) the token's `isPaused` for every feature and the sequencer uptime feed, at the latest block. TRANSFER, MINT or BURN paused is the new decision `paused`, refused whatever `failOpen` says; a sequencer down, back less than an hour ago or not read as a complete round, a latest block more than 120 s old or ahead of the clock, or a node that could not be read or is not Base is `unknown` and refused whatever `failOpen` says (pre-merge audit, 09.12: no current price is not an outage); a pause that could not be read, with the sequencer up, is `unknown`, which `failOpen` decides. Every answer the guard reads is capped at 8 MiB, and an RPC's chain id is repeated only as a hex number. Every allowed decision on Base carries `onchain`. `chainCheck: false` turns it off.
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
- **The Buy skill's limit mode gets the user's own rules, an approval above a threshold, and a sandbox** (owner, 08.12).
  - *A policy:* one object, `{ maxPerBuyUsd, maxPerDayUsd, allowTickers?, denyTickers?, approveAboveUsd? }`, in
    `~/.buy-stock-token/policy.json` (set on the dashboard's "Rules" card; no flag moves it), with any `policy.json`
    beside the grant read too, the stricter holding. `spend.mjs` holds every buy to it before
    anything is sent; the day is a rolling 24 hours counted from the agent's own record of its swaps. `--policy` and
    `--approve-above` only tighten it. A policy that cannot be read, or has a key it does not know, stops every buy.
    Under a policy `--state-dir` cannot move the day's record. The limit on chain stays the cap; the policy is a
    stricter local layer under it, and an agent that can write the user's files can undo it.
  - *Approval above a threshold:* a buy (or a basket's total) above `approveAboveUsd` stops once its check has passed,
    with exit 9 and `approval_needed`. The user approves it on the dashboard, where their wallet signs a text naming the
    stock, the dollars, the wallet, the agent, the grant, the id and the time it ends; `--approval <id>` then buys it
    once. The signature is checked against the grant's wallet (its key, or ERC-1271 for a smart wallet); no flag of the
    skill approves, so an agent cannot approve itself. A smart wallet's answer is asked of Base's own RPC, never the
    run's `--rpc`, and only the whole magic word counts. Each approval is used up before any USDC is taken, and its
    files copied under another id are no approval.
  - *A sandbox:* `sandbox.mjs setup` funds a fresh agent and a made-up wallet on a local fork of Base (anvil or
    Hardhat), and `spend.mjs --sandbox` runs the real path against it: the same check, route, pull, approve and swap,
    with nothing sent to Base. It refuses any RPC that is not a development fork on this machine, and a sandbox grant
    is refused without `--sandbox`; `--sandbox` runs only a grant and key from a folder `setup` marked.
  - **`@proofofstock/guard` 0.6.0:** `createGuard({ policy, approve })`. With a policy every `beforeBuy` needs `usd`, and
    a buy outside it is refused with `decision: 'policy'` and a named `policy_rule`; above `approveAboveUsd` only the
    integrator's `approve` function can let it through (there is no per-call flag). `recordBuy`, `normalizePolicy`,
    `tighterPolicy`, `policyCheck` and `needsApproval` are new exports.
- **The buy skill's limit mode: the agent buys by itself within a limit the user signs once** (owner, 06.12).
  `grant.mjs` opens a local page where the user signs a Coinbase spend permission (USDC only, to the agent's own
  address only, at most $N a day, until a date; enforced by the SpendPermissionManager on Base) or approves a USDC
  allowance of $N in total (any wallet). `spend.mjs` then takes "buy $5 of NVDA on Base": the same full check as the
  browser mode, plus what the limit has left, the user's USDC and the agent's gas, all read on chain, before any USDC
  moves; the swap is built to be sent by the agent and to pay the user's wallet, and its decoded data must say so.
  Anything that fails after the USDC was taken gives exactly it back. The agent's key is its own (`agent-wallet.mjs`),
  signs EIP-1559 transactions for Base only under a gas cap, and is never printed. `agent-buy.mjs` gains `onBehalfOf`
  for this. Mutation locks: spend, grant read, agent key, grant server, grant page, and the shared local page server.
- **Both buy-skill pages let the user pick a wallet** (owner, 06.12). With several wallet extensions in one browser
  (MetaMask, Rabby, Coinbase Wallet, Phantom...), each one that announces itself (EIP-6963) is listed by name, and the
  page asks only the one picked, never whichever holds `window.ethereum`; picking another drops the last one's check
  or limit. A wallet's name is shown as text, its icon only from a data: image. A wallet that does not announce is
  still found as `window.ethereum`. Mutation locks for the picker.
- **A dashboard for the buy skill's limit mode** (`dashboard.mjs`; owner, 06.12). One local page where the user picks
  and switches wallets, sees the agent's and the wallet's balances on Base and every limit with what is left on chain,
  gives a new limit (held to the form before the wallet is asked), revokes one, and starts a buy by the agent within a
  limit or one they sign themselves. A buy runs only for a grant file of the folder by its plain name and a request of
  the usual form, one at a time. `grant.mjs`'s routes are shared with it (`grantHandler`), and so is the page's check of
  a limit (`grant-sound.js`). Mutation locks for its server and page.
- **The dashboard after an outside review** (06.12). A grant or revoke keeps the account it began with for every
  request and answer, and nothing else that asks the wallet (connect again, change account, another wallet, "I sign it
  myself") can start while it runs. The wallet card shows what the wallet lets the agent take on Base, listed limit or
  not, with a Revoke: an approve that was mined without a grant file can be undone too. A transaction's outcome is read
  on Base by the dashboard, not taken from the wallet, and "Revoked" is said only once Base shows nothing left. Wallet
  requests time out instead of holding the page; the agent's buy is watched for 15 minutes at most. On the server: one
  revoke at a time and never beside a buy; each limit asked for keeps its own id and file name; a grant's lock file
  holds an id of its own and is touched while a buy runs, so a long buy keeps it and an unlock never removes another
  run's lock; a limit that rounds to less than one USDC unit is refused. The grant and buy pages drop an answer asked
  for before the wallet's account changed, and a wallet that went away is no longer replaced by the first one listed.
- **The agent's key file can be sealed by Windows** (`key-store.mjs`; owner, 06.12). `agent-wallet.mjs seal <key>`
  replaces a plain key file with one encrypted by DPAPI for the current Windows user (with an entropy string of its
  own), only after the sealed file opens to the same address; on Windows `new` writes it sealed. Every script reads a
  sealed file and a plain one alike. The key goes to PowerShell on stdin and back on stdout, never on a command line.
  It stops a copied file (backup, sync folder, a scan that copies files out), not a program running as the same user.
  Mutation locks for it.
- **A basket of 2 or 3 stocks, and "check only"** (owner, 06.12). `spend.mjs` and the dashboard take "buy $5 of NVDA,
  $3 of AAPL and $2 of TSLA on Base": every stock goes through the whole check and its dry run first, with the limit,
  the wallet's USDC and the agent's gas held to the basket's total, and none is bought unless all pass. Then each is
  bought in turn, checked again just before its USDC is taken; one that does not end bought stops the rest, and the
  agent says which were bought (nothing is sold). `--check` (and the dashboard's "Check only") runs the check and the
  dry run for one stock or a basket and sends nothing. The dashboard's Buy card takes up to three stocks.
- **Basket fixes after an outside bug hunt** (06.12). A partly bought basket exits 7, never with the failed stock's own
  code (5 or 1 read as "nothing bought"); a stock whose outcome is not known keeps 6. The word "of" is never read as a
  stock ("$3 of ON Base", "$5 ofNVDA" are refused; OFG in capitals is read). A request longer than any basket is
  refused before a regex reads it. `spendBuy` given a basket total that is not a number returns `bad_input` instead of
  throwing. The bug hunt's cases are kept as `basket-bughunt.test.mjs`; stale mutation locks renewed, new ones for the basket.
  After an outside review of the basket: the Buy card refuses the ticker OF itself, as the server does, and the exit
  code legend says that 0 with `--check` means the check passed and nothing was sent.
- **After a second outside review** (06.12). Sealing overwrites the plain key in place and flushes every write to
  disk, so a power cut leaves a key file that opens either way; a new key that does not open to its address is not
  kept; Windows PowerShell is called by its full path. The dashboard checks that the hash a wallet gives is a
  transaction from the account asked to the contract asked, locks the form while the wallet is asked, says which amount
  and account a prompt is for and what to do if one times out, and resets fully when the picked wallet goes away. One
  answer to a limit at a time; a revoke from the command line takes the grant's lock. The connect button says
  "Connected" while a wallet is.
- **A buy skill that the user signs in their own wallet** (owner, 05.12). `packages/buy-skill/buy-stock-token` lets an
  agent take "buy $20 of NVDA on Base" through the full check (the issuer's contract, the quote held to the issuer's
  reference, a dry run from that wallet) and hand the user a local page (`127.0.0.1`, a random path) where a browser
  wallet extension signs an approve of exactly the amount and the swap. The agent never signs. The page signs nothing
  older than a minute, for another account or off Base, and the aggregator's swap data is decoded and held to the check
  (recipient, token, amount, minimum) before it is shown.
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
- **One ticker rule for every tool that takes a token** (owner, 15.12): `check_before_buy`, `simulate_buy`,
  `get_stock_passport` and `/api/passport` (`ticker` instead of `address`), and `list_recent_signals` and `/api/signals`
  (`symbols`, joined to `tokens`). A ticker resolves only to the one token on the issuer's own list on that chain with
  exactly that ticker or ISIN; it never resolves to a look-alike, even where the search names one (a copied ticker names the issuer's token, not the copy); several
  or none is refused with `bad_arguments`, the closed `reason` and the `candidates`. The answer says what the ticker
  became (`resolved_from_ticker`, `resolved_symbols`). An exact match on a co-issuer's list of the chain read fresh
  (Ondo, Dinari) resolves too. A list that could not be read is no answer: the call says to ask again (a 503, `unavailable`),
  never that no issuer-listed token has the ticker. Something that starts with `0x` is never searched as a ticker.
- **`check_before_buy` takes a ticker** (owner, 15.12). `token` may be a ticker or ISIN (`TSLA`, `TSLAc`) as well as a
  contract address. It is resolved by `simulate_buy`'s own search to exactly one issuer-listed token on that chain, and
  the answer names the contract it resolved to, in `token_address` and in its first sentence, and says the decision is
  for that contract alone; `resolved_from_ticker` keeps the ticker as asked. A ticker that matches several tokens, or none exactly, is refused with
  `bad_arguments`, a closed `reason` (`ticker_ambiguous`, `ticker_not_exact`) and the `candidates`: never guessed,
  nothing quoted or checked.
- **An MCP prompt, `safe_buy`** (owner, 15.12). `prompts/list` and `prompts/get` on the HTTP server: arguments `chain`,
  `token`, `usd`, and one message that walks an agent through one `check_before_buy` call and what to do with each
  answer. Any answer it does not name, or none, is no buy; so is a re-check before signing that is not ALLOW or whose
  `code_fingerprint` still differs. `initialize` declares `prompts`. Arguments not in their form are refused with `-32602` and not said back.
- **The visit counter keeps a tool call's answer code** (owner, 15.12): the code from the closed list
  (`buy_allowed`, `bad_arguments`, …) and nothing else of the answer, never the arguments. The daily report counts
  them as `tool:code`. `prompts/list` and `prompts/get` are counted by name. [What we count](docs/legal.md#what-we-count)
  says so.
- **An audit of what the core answers, token by token** (owner's spec of 09.12, stage 1). `scripts/audit/core-truth.mjs`
  asks the site's own `simulate_buy` (`GET /api/simulate`, no wallet, quotes only) for every token of every issuer list
  the site holds, Coinbase and Dinari on Base, Robinhood and Ondo on Robinhood Chain, at $100, $1,000 and $10,000, one
  call at a time and well below the rate limit. It prints aggregates only, per chain and issuer: listed, minted and
  quotable; the round-trip loss of the served quote and of the best line read (median, p75, p90); how many would be fit
  under a 50% and a 10% round-trip rule; answers without a price by reason; the gap between Aerodrome and KyberSwap; the
  share priced more than 2% from the issuer's reference. It writes the cases worth a look by hand beside its report,
  outside the repository; its results never enter git. A partner key, when given, is read from a file and only sent in
  its header.
- **Use of our data, in the terms and to machines** (owner, 09.12). `docs/legal.md` gains "Use of our data": the code
  stays under the MIT licence, and the data the service serves (answers, pages, lists, history, buyer figures, anchors)
  may be used by an agent or app to decide on a token, shown and quoted with its time and source, and read and cited by
  answer engines, but not used to train, fine-tune or evaluate models, collected in bulk into a dataset, or
  redistributed. On a breach access may be refused or a key or pass revoked.
  - Every answer that carries data (not a refusal) now carries `tdm-reservation: 1` and `tdm-policy` pointing to that section, and
    `/.well-known/tdmrep.json` reserves every path (W3C TDM Reservation Protocol). `robots.txt` is unchanged and no
    page says `noai`, so answer engines keep reading and citing the pages.
  - A one-line usage note in `llms.txt`, the MCP server's instructions, `server.json` (registry publisher data), the
    HTTP API reference and the README.
- **The outside canary runs the site in a browser** (owner, 16.12: "put up watchmen, so that from now on I know when
  something does not work"). Headless Chrome on GitHub's runners does what a visitor does on the live site: picks NVIDIA
  on /demo and must reach the original and the simulated buy with a clean console; opens `/?base=NVDAc` and a typed
  TSLA in the terminal; looks at / and /impostors at 1280 and 390 px for anything past the window's edge; finds the
  exam chip filled; and finds a ranked token for every chain on /now. Each check is its own workflow step, and stp-health
  names the failed steps in its `canary:failed` alert (read from GitHub's public API; the public repository still
  holds no secret).
- **The host runs the same browser canary every 30 minutes** (`stp-canary.timer`, `scripts/stocks/host-canary.mjs`):
  GitHub runs its schedule hours apart, and the owner asked to know within the hour. A check that fails twice, a minute
  apart, is a `host-canary:failed` alert from stp-health naming the check, its URL and the reason; the canary not
  finishing a run for 90 minutes is `host-canary:stale`. No token and no secret. GitHub's canary now counts as stale
  after 12 hours instead of a day.
- **The canary looks for scripts an edge injected into the page**: Cloudflare's Web Analytics beacon was injected into
  every page and refused there by the CSP (`script-src 'self'`). The site counts its own visits, so the injection is
  turned off rather than allowed; the canary fails if it comes back.
- **Dinari's dShares on Base** (competitor review, owner, 08.12). Dinari is read as a second issuer on Base, beside Coinbase: an address its `DShareFactory` holds is `listed: true` with `issuer: "dinari"` and its own `list_proof`, on `/verify`, the batch, MCP, the passport and the badge, and the look-alike lists leave it out. Dinari publishes no keyless list, so its own record is read on chain, from the factory Dinari's release file names, at one finalized block, dShares and wrapped dShares (`AAPL.dw`, each checked by its own `asset()`), checked against the factory's `isTokenDShare`, and confirmed at that block by a node of a second operator (by registrable domain), labels included. While Dinari's list is not fresh, an answer on Base names it in `co_registries_unavailable` and makes no impostor claim, `check_before_buy` answers `unknown` (`registry_unavailable`) rather than `not_listed` for a token on no list that was read (Ondo's list on Robinhood Chain the same), and the denylist is 503; the passport of such an address names the list in `co_registries_unavailable`, with no resemblance or look-alike listing (the claim gate), and MCP `stock_passport` leads "CANNOT TELL" (Ondo on Robinhood Chain the same). `/api/status` carries each chain's `co_lists`, and stp-health alerts when one is not fresh. `issuer` and `list_proof.issuer` take the new value `dinari` (passport schema). The share page names Dinari, with its wrapped token on the share's page.
- **Signed receipts, on the Base Sepolia testnet** (owner, 17.12). Where the host turns it on, `/verify?...&receipt=1`
  returns the receipt with an EAS offchain attestation inside it: EAS's own offchain format (version 2), signed by a
  dedicated key whose address is published in `/.well-known/pos-eas-attesters.json`, under a registered schema that
  carries the token's chain and address, the verdict, the block, the issuer, the list's hash and read time, the rule's
  hash, the service version, the receipt's own sha256 and the hash of a fixed notice. It is left out of the receipt's
  sha256 and covers it, so every receipt hash ever issued still holds; it verifies with the EAS SDK and on
  base-sepolia.easscan.org. A signature proves we said it, not that it is true.
  - Only a definite verdict from a fresh list of that chain's own issuers, at a block we read, for at most five
    minutes; anything else goes out unsigned and the answer says why. No recipient: it never names who asked.
  - `scripts/attestation-check.mjs` checks one offline against the published key, with closed exit codes (0 valid,
    1 invalid, 2 expired with `--current`, 3 not our key, 4 could not check) and `--expect-token` / `--expect-chain`.
    `--current` also asks whether the list it was read from is still at most 15 minutes old now, not only at issue; a
    list read after the statement, a clock that is not a number and an oversized easscan link all fail closed.
    It reads the receipt with its attestation inside, and nothing else: a whole answer or an attestation alone is refused.
  - Off by default and off everywhere until the host sets `STP_EAS_ATTEST=base-sepolia` and hands the unit the shared testnet key
    (`ImportCredential=pos-testnet-signer`); off, the answer is byte for byte what it was. Host steps: `deployment/EAS-ATTESTATIONS.md`.
- **An ERC-8004 registration file, for our entry in the agent Identity Registry on Robinhood Chain** (owner, 12.12).
  `/.well-known/agent-registration.json` serves `apps/agent-registration.json` as committed: the registration-v1 type, what
  an agent calls us for, the MCP endpoint, the site and the contact, `x402Support` and an empty `registrations` until
  the owner registers. It is the `agentURI` the on-chain entry will point to, at the path the spec names for proving
  the endpoint domain is ours, so agent catalogues that read that registry can list us.
  - `node scripts/erc8004-register-calldata.mjs` prints the contract, the chain, the function and the calldata of
    `register(string agentURI)` for the owner to send from their own wallet. It encodes only: no network, no key.
  - nginx passes the path to the app on both hosts, GET only, before the dot-path refusal.
- **The site's own errors go to Sentry** (owner, 16.12): a request that failed, an error the server logs, and a crash,
  so a fault is seen before a user reports it. No SDK: one small sender (`apps/error-report.mjs`) posts an envelope to
  the ingest endpoint, in the background, with its own timeout; a send that fails never touches the request.
  - On only with `SENTRY_DSN` in a root-only file on the host (`/etc/pos/sentry.env`); without it nothing changes.
  - A buyer's address is never sent: no request body, query string, header, IP or RPC URL; every long hex in a
    message becomes `0x…` or `<hex>`, and the request is named by its path template only.
  - At most 30 events a minute, the same error once per five minutes, at most four posts in flight.
  - A crash's event is written, already scrubbed, to the unit's own state directory and sent by the next start.
- **stp-health tells the owner when the exam stops** (`exam:stale`, `exam:failed`): no report from the last 36 hours
  (the site's own limit, past which it hides the exam), told once and once more when a report lands; and the exam
  workflow's newest completed run that did not pass, with the run linked. Both are read from the public repository
  with no token; GitHub not answering is neither an alert nor a clear.
- **Guard 0.6.7: `npx @proofofstock/guard doctor`, and examples for the Vercel AI SDK, the OpenAI Agents SDK and
  LangChain.** `doctor` joins the decision journal's `verify-journal` command and prints one plain line per check: the guard
  installed and npm's latest (a failed npm read is only said), whether `proofofstock.com/api/status` answers and in how
  many ms, how old each issuer list is there (past 15 minutes is a failure: no verdict is given for that chain), and with
  `--policy <file>` the spending policy as the guard reads it. Exit 0 when all passed, 1 when one failed; it reads only,
  and prints nothing an answer says beyond numbers and short codes. Both commands share the package's existing `bin`, and
  `cli.mjs` and `doctor.mjs` ship. Any other issuer's list on a chain fails
  too when the service does not call it fresh by its own window, or when its last read failed. `agentkit` gains
  `buyAction(guardOptions, { swap })`: the guard asked inside the buy about its own contract and dollars, and the host's
  swap called only on an allow, with exactly those. A check on its own stays advisory, since its `usd` is the model's
  word and nothing ties a later swap to it. The three examples (`examples/vercel-ai.mjs`, `openai-agents.mjs`,
  `langchain.mjs`) give the model that buy tool, plus an advisory check made without the policy, in each framework's
  tool helper (the Agents SDK in strict mode, every field required). They run offline against a made-up issuer list.
  The tools take chain, tokenAddress, claimedSymbol and usd alone; `usd` must be a number above 0; the policy and
  `approve` (a callback to a human) are the host's, never the model's.
  The host's `swap` answers `{ ok: true }` (made), `{ ok: false, sent: false }` (never broadcast: the dollars go back
  to the day) or anything else, a throw included, which may have been sent: counted as spent, and the model is told
  OUTCOME UNKNOWN, do not retry (`agentkit.d.ts`, new). `failOpen` never makes a buy. In doctor, a chain whose status gives
  no `co_lists` fails, and so does another issuer's list with no age.
- **`verify-journal` reason codes.** Every failure carries a closed code (`JOURNAL_FAILURE_CODES`: `head_missing`,
  `head_bad`, `unreadable`, `empty`, `bad_line`, `torn_end`, `cut_start`, `chain_broken`, `out_of_order`, `end_cut`),
  printed at the end of its `FAIL` line and returned by `verifyJournal` as `code` and `codes`; typed in `index.d.ts`
  and listed in the README. Every one still exits 1.
- npm-version and npm-provenance badges in the guard README and the repository README.
- **`@proofofstock/guard` 0.6.6: a local decision journal.** Every `beforeBuy` and `beforeBuyMany` outcome, allowed or
  refused, is one record: the time, chain, token, ticker, dollars, the decision and a stable code for why, the policy
  rule and gap reason, whether it was let through only by `failOpen`, the hold, and whether a human was asked and what
  they said. A ring of 1000 in memory by default (`journal: { size }`, `guard.journal()`), an optional local JSONL file
  (`journal: { path }`, rotated past `maxBytes` with `keep` older files) and an `onDecision` hook. Nothing goes over the
  network, no reason text or answer body is kept, and a write or hook that fails never changes a decision.
- Every decision now carries `reason_code`, a stable word for why (`listed`, `impostor`, `max_per_day`, `max_gap`,
  `registry_unavailable`, `identity_unreadable`, …), and with an approval asked, `approval` (`yes`, `no`, `error`,
  `unavailable`). The reason text may be reworded; the code is not.
- **The codes are a closed list with what to do (owner, 12.12).** `REASON_CODES` is exported and typed, each code with
  an action (`buy_ok`, `do_not_buy`, `ask_human`, `ask_again_later`), and every decision carries its `action`; a test
  reads every decision path and fails on a code outside the list. Names are the server's own where the meaning is the
  same.
- **A tamper-evident journal file, and `npx @proofofstock/guard verify-journal <path>`.** Each line carries its number
  and the sha256 of the line before it (across a rotation too), and `<path>.head` says where the chain ends, where it
  began and where the oldest kept line starts (moved only by retention); the command says in plain lines whether the
  journal is well formed, in order and one chain from that start to that end, and exits 0 or 1. A start cut off or a
  rotated file removed fails (outside review). The head is written atomically, and a lost head is rebuilt from the
  files (marked, and said by the command), never a new chain inside them; one left behind by a stop is moved forward
  over the lines that chain from it. A deny names the entry that matched.
- **README: "Threat levels and known limits".** What the guard holds against an outside caller, a hostile token, a
  compromised upstream and your own agent, and what it does not, each with the test that shows it. The release tool
  now refuses a guard version whose changelog has no `Known limits` line for it.
- **`@proofofstock/guard` 0.6.4: a gap limit in the spending policy, `maxGapPct`** (off by default). In percent: a buy
  whose on-chain price is further than this from the issuer's reference, either way, is refused with
  `policy_rule: 'max_gap'`. The gap is the passport's `latest.premium`, read with one more request per buy. It fails
  closed, whatever `failOpen` says, with a `gap_reason`: `over_limit`, `gap_unknown` (no passport or no premium),
  `gap_stale` (a reading older than 30 minutes, or a held reference) and `reference_frozen` (outside the regular US
  session, the issuer's price frozen since the close). An allow carries the `gap` it was held to; the gap is held
  before the human is asked to approve, and read again after the yes, so a late approval never goes out on a
  reading that has gone stale or crossed the close. `tighterPolicy` keeps the smaller limit. The AgentKit action names the rule
  and the gap in its line; the limit is the host's policy, never an input of the action.
- **PosGuard, an on-chain "safe to acquire" check (code and tests only, not deployed)** (Spec A v2, owner 12.12:
  testnet, then an outside audit, then mainnet). `evm/guard` holds an immutable contract another contract reads before
  letting anyone acquire a tokenized stock. Identity is read live from the issuer's own contracts: Robinhood's token
  factory map on Robinhood Chain, the B20 precompile with Coinbase's factory and salt on Base, Dinari's
  `isTokenDShare`. A copy of an issuer's factory is not asked. Our keys can only restrict: halt leases that time lifts,
  a liveness beat, roles granted after a delay. Consumers gate acquiring only; two examples (a v4 hook, an ERC-4626
  vault) show it. Forge unit, consumer and invariant tests, read-only fork tests, and `scripts/live-check.mjs` for
  the precompile reads a fork cannot run. `docs/guard-registry.md` states what a reader trusts.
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
- **The weekly Impostor Report on the site: `/impostors/digest`** (owner, 22.12).
  - The newest issue is shown in full, then every earlier one, each at its own address,
    `/impostors/digest/YYYY-MM-DD`.
  - An issue is the file the digest published for that week. Its figures are never worked out again, and no node
    is called.
  - Each figure links to its rows on `/impostors`. A method line says what a look-alike is, what "flagged this
    week" counts, and that the figures come from our archive.
  - An Atom feed at `/impostors/digest.xml`.
  - The issue's card is its link preview.
  - It is linked from `/impostors`, the sitemap and llms.txt. The sitemap and llms.txt name it only once an issue
    is published.
  - The folder is read as plain files only: a link, a pipe or a device in it is never opened or waited on, no
    file is read past its size cap, and only the newest ten years of issues are read.
- **`impostor-digest.mjs --publish YYYY-MM-DD`** copies an approved issue and its card to the site's digest folder
  (`STP_IMPOSTOR_DIGEST_DIR`, read only for the site). It never publishes an issue built with `--force`, and never
  publishes the same day twice without `--replace`. It publishes only an issue the page itself would show, on a
  real day, and always with its card, so a replaced issue never keeps the card of the one before it.
- The digest's wording of figures (two-figure lower bounds, dollars, the "as of" time) now lives in one module that
  the script and the page share.
- **`/api/impostors` gives `published` per chain**: the look-alikes the answer and the `/impostors` page show, after the
  issuer gate. `listed` stays the list file's own count, which may still hold a token its issuer has listed since.
- **`/integrators`: Integrators & resellers** (22.12). For anyone who serves our answers to other agents or users:
  reselling is welcome at any price; a free partner key (its own rate, no shared limits, asked for by mail) is the
  better path than a pass shared behind a proxy; three rules for everyone (attribution with the verdict's
  `checked_at` and a link, no cached verdict served as current past `/verify`'s own shared cache lifetime and never an
  answer we mark `no-store`, the signed receipt passed through unchanged); breaking them revokes the key. It says
  plainly what proves what: only a signed verdict (or a receipt's EAS attestation, on a testnet today) proves where an
  answer came from, against a key the agent trusts; a plain receipt proves the list it was decided against. Linked
  from the footer's Company column, the sitemap, llms.txt and the docs index. Every figure on it comes from the code's
  own constants.
- **`X-POS-On-Behalf-Of`**, optional, with a partner key: an opaque id for the end agent a call serves, 8 to 42
  letters, digits, `-` and `_`; anything else is a 400 before the key is charged. Obvious wallets (EVM, Bitcoin, Solana),
  hashes and phones are not counted, nor UUIDs, digits-only ids and our own keys: the call is served as usual, not counted, and the answer carries `X-POS-On-Behalf-Of-Status: ignored_personal_looking`; we cannot detect a username, so never send one. Only counts are kept: per key and UTC day,
  the calls and the distinct ids through a day's salt held in memory, in `STP_ON_BEHALF_DIR`, deleted at 360 days and
  not in the backup; the id itself is never stored or logged. Without a key the header is ignored. Documented in the
  HTTP reference and `/openapi.json`.
- **The 30-day key on sale: x402 and a Buy button** (owner, 18.12). `GET /api/key30` sells a partner key valid 30 days
  for one x402 payment of exactly 50 USDC on Base, no renewal, no account. The key is written only after the settlement
  is confirmed, under the keys lock, one per payment, and shown once in the paid answer; the host keeps its hash and the
  payment's ref, never the key. On `/impostors` the key box shows the price and the payee, then a Buy button: the
  person's own wallet signs the payment (EIP-3009, EIP-712 typed data) and the page shows the key once with a Copy
  button. Until the host's payment module names the offer, the route is a 404 and the page keeps "write to us".
  A paid key stays redeemable for 31 days: by the buyer's claim (`X-POS-Claim`) from any address, or from the address
  that paid. With a claim the buyer sends the key back once (`X-POS-Key-Received`) to settle it; until then, and for a
  key never delivered, the same payment issues a new key in its place only when the buyer asks (`X-POS-Reissue: 1`), at
  most one every two minutes. After signing, the Buy button treats a 429 as "wait" and asks again. Once signed, the Buy button keeps
  the payment in the tab and asks again until a definite answer, across reloads, never signing twice.
- The owner's payment alert names a 30-day key or a case context call beside the pass.
- **Four counts in the landing's hero** (owner, 09.12). One compact card under the agent wire, in the hero's right
  column (under the hero's text on a phone): checks answered over 30 days, from the same counter as /status; the AI
  agents that used Proof of Stock, the general count GET /api/status/agents gives (every program that called MCP or
  the API, our own monitors left out), with the apps that named themselves as small print in its title; the issuer
  tokens on the lists of the chains the page shows; and the look-alikes on our list as published now. Each is a number
  and a short label, with one "How we count" link to /status; the detail is in each number's title. The server writes
  the numbers into the page when it builds it, the browser fetches nothing for them, and a number counts up once on
  first view, never under reduced motion or without script.
  - A window the counts do not cover says the real number of days ("AI agents, 12 d" while the agent store is
    younger than 30 days). A source that cannot be read gives a dash and "not counted", never a number: no daily
    summary in the last two days, an agent count with no number or no agent in the last two days, an issuer list not
    fresh on any chain shown (no partial sum), or a look-alike list that is not published right now.
- `GET /api/status/agents` also gives `last_day`, the newest day with an agent.
- **An alert when the rate limit refuses a partner, runs a partner close to its limit, or refuses the free minute at a
  steady rate** (owner, 09.12). Until now a partner refused with a 429 was seen by nobody until it complained.
  - The site counts refusals at the limiter, per partner key (by its id and the owner's name for it, never the key),
    for the free minute as a whole (with the distinct callers refused each UTC day, hashed with a salt drawn for that
    day and kept in memory only) and per paid pass, and writes the counts every minute to a small file on the host.
    Memory is bounded: 26 hourly buckets, 200 partners and 500 passes an hour, 100 000 distinct callers a day.
  - `stp-health` tells, through the usual alert path: `limit:partner:<name>-<id>` for any refusal of a partner key in
    the last hour, `limit:partner-near:<name>-<id>` for a key at 80% of its units a minute in 5 or more minutes of an
    hour, `limit:free` past 1000 free-minute refusals an hour, and `limit:state` when the counts stop being written.
    Each text gives the name, the count, the hour and the step to take; none carries an address or a key.
  - The daily message gains a line per partner key (calls, peak units a minute, refusals) and one for the free minute
    (refusals, distinct callers refused) for the day before.
  - `GET /api/status/limits`: refusals this UTC hour as totals per class (partner, free, pass), with no partner named.
- **A dispute path for `/denylist.json`.** Every row carries `dispute` (a mailto with its address), the file says who
  curates it (`curation`), and the maintainers' dated decisions, a file in the repository changed by pull request
  (`denylist/decisions.jsonl`), are public at `/api/denylist/decisions`: `remove` takes a row out of the denylist and
  of every look-alike answer, `keep` leaves it and says so on the row. The log is anchored daily with the data. The last
  line for an address in the file is in force; a `remove` names the flag it was decided on and stops applying when the
  flag reads otherwise (a rename back to the issuer's name is flagged again); a line that does not check stops the read
  (the last good copy stays; with none, no look-alike is claimed and `/denylist.json` answers 503). A flag on an address
  the issuer lists but the hold still holds is never published.
- **"US market closed" said everywhere, plainly** (owner, 11.12). Outside the regular US session the issuer's price is
  the last close while the pools keep trading, so a gap then is expected and is not a depeg; it used to read like one.
  - Every answer with a price or a gap carries `market: { session, reference_frozen_since, note }`: `/verify` (single,
    batch and receipt, inside its hash), the passport, `/api/overview`, `simulate_buy`, `check_before_buy`, and their MCP
    tools with `verify_stock_tokens`, `get_stock_passport` and `list_largest_gaps`. Outside the session `note` is the
    summary's first line. A reference the issuer keeps quoting after the close (Robinhood's weekday hours) is not frozen.
  - A gap past the limit outside the session, against a frozen reference, is a caution: `premium_check.caution:
    "reference_frozen"` in `simulate_buy`, and `max_premium` `unknown` (`reference_frozen`) in `check_before_buy`, never
    a deny on its own, up to max(3 x the limit, 10%): past that it denies (`reference_frozen_gap_too_large`). Look-alikes,
    delistings and pauses deny at any hour, as before. A session the holiday table does not know is never relaxed: normal
    rules, alertable, a gap may trip.
  - Frozen is per token, from its own reference time: an issuer still quoting after the close is measured as live. A
    batch and the board say the session only; each result and board row carries its own block.
  - No site-wide market banner (owner, 12.12): the session is said per token. A gap measured against a frozen
    reference carries an `after-hours`, `pre-market` or `closed` badge on the token page, on `/now` and in the terminal.
  - Premium signals (`premium_above`, `premium_back`) carry `data.after_hours` and say it in their summary.
  - Every gap and gap alert says whether it may be an alarm: `alertable` with `not_alertable_reasons` (`after_hours`,
    `reference_frozen`, `stale_reading`) on the passport's `latest`, `premium_check` and premium signals; the answer
    says why when it is not.
  - The NYSE holiday and early-close table is held per year (2026, 2027) by its own test.
- **The MCP Server Card** (16.12). `/.well-known/mcp/server-card.json` and `/mcp/server-card` answer with the card
  SEP-2127 defines (schema v1): name, title, description and version from `server.json`, the endpoint
  (`streamable-http` at `/mcp`) with the protocol versions it speaks, and each tool of `tools/list` in one line under
  `_meta["com.proofofstock/tools"]`. It is built from `server.json` and the live tool list, so it cannot drift from
  either. Plain JSON, or `application/mcp-server-card+json` when asked; readable from any origin, cached for an hour,
  with an ETag. `llms.txt` and `/.well-known/mcp.json` link it.
- **A local MCP server on stdio with the HTTP server's fourteen tools** (for the Glama listing, 18.12). `node
  apps/stocks-mcp-stdio.mjs` (or `npm run start:stdio`, or the `proof-of-stock-mcp` bin) starts with no key, no data
  directory and no environment variable, and writes nothing to disk or to stderr. Its tools/list is the site's own,
  from `apps/stocks-mcp-http.mjs`, and each answer is worded by that same code on the caller's machine.
  - the data comes from proofofstock.com's public API under the free limit: the JSON API for eight tools; four
    (`list_stock_tokens`, `list_largest_gaps`, `compare_venues`, `list_recent_impostors`) are answered by the public
    `/mcp` route; `verify_anchor` recomputes the manifest's hash here from the published `/anchors/` files and
    `get_data_freshness` is computed here from `/api/status`.
  - a refusal of the site's rate gate (401, 402, 429) is passed on unchanged as a JSON-RPC error, a 402 with the site's
    x402 offer whole in `error.data.x402`. One request per call, a 25-second timeout, never retried.
  - `scripts/stocks/anchor.mjs` reads a day's anchor from any reader (`anchorFrom`); `anchorFor` reads the disk as before.
- **The MCP tools are watched every 15 minutes, and a broken one is told at once** (owner, 22.12). The health check now
  calls every MCP tool over the public endpoint with the example its own schema publishes, and the two REST answers
  agents call most, and alerts when one fails two runs in a row: a timeout, a malformed answer, an error code, a wrong
  verdict for a listed token, or a tool missing from the list. Once an hour it also reads the counts of real callers'
  calls: a server error, a tool refused on most of its calls, a spike of unknown tool names, or a day with no calls.
  - The probe is first party: its user agent is never counted, and it is charged to its own key, never to anyone's limit.
    Without its key it calls no tool and says so. The tools that reach the node or the quote aggregator are asked hourly.
  - Messages carry tool names, answer codes and schema field names only, never a caller's values, address or agent.
- **`next`: what to do now, in every answer about a token** (owner, 15.12). `check_before_buy`, `simulate_buy`,
  `verify_stock_tokens`, `find_stock_token` and `get_stock_passport` (and their HTTP routes) carry up to five steps from a
  closed set:
  - for ALLOW: buy this address before `until`, re-check before signing, pass a wallet for the dry run;
  - for DENY or a look-alike: do not buy, and the issuer's own contract;
  - for UNKNOWN: ask again later, or retry without `strict` when only that refused;
  - for an ambiguous ticker: call again with one of the candidates;
  - otherwise: find the address.
  Steps are built only from our own words and checked addresses. A look-alike is never named as the thing to buy, check
  or pick.
- **Errors say how to fix them** (owner, 15.12): a `bad_arguments` or `not_found` error of those tools ends with one
  line ("To fix: …", also `fix`). So do a schema refusal and an HTTP 400 or 404 of their routes.
- **The agent tasks** (owner, 15.12): `scripts/stocks/agent-task-check.mjs` runs plain-language tasks ("buy $50 NVDA on
  Base", "is this TSLA token real?", "what changed for NVDA today?") against the MCP server with a scripted agent, in
  `npm test`. Each must be reachable from the instructions and descriptions in at most two calls, with only what the
  task gives. Before a release that changes tools, the same tasks go to a real model (deployment/RELEASING.md).
- **A frozen pool sets no premium alone** (peg audit follow-up). A pool nobody trades keeps its last price, and its
  premium then moves only with the issuer's reference.
  - The recorder keeps, across runs, since when each pool has been at exactly one price (`pool-still.json`,
    `evm/core/stocks/pool-still.mjs`). A pool is frozen after 6 hours still while the reference moved more than 0.5%;
    a pool that stands still while the reference does too (a weekend) is not. The threshold was chosen from the audit
    corpus, and the reasons are in the code.
  - A frozen deepest pool that no live pool backs within 2% is refused as `pool_frozen`, decided last, its price
    kept. Each pool in `pools.top` carries `still_since` and `frozen`.
  - The passport says `pool_frozen`, simulate_buy carries it in `context.notes`, and the signal feed has a
    `pool_frozen` signal: only the reference moved.
- **The daily peg audit names new anomaly episodes**: a lone pool, a frozen pool, `pools_disagree` and a reference
  too old in the regular session. Each is compared with the day before's tokens, and the new ones open the entry.
- **Executable pool quotes beside the peg readings, for a lab study** (16.12). A separate job, `stp-peg-quotes`
  (scripts/stocks/peg-quotes.mjs), asks each stock pool's own quoter every 20 minutes what $100 and $1,000 buy and
  sell for. It covers Uniswap v3 and hookless v4 on both chains, Aerodrome Slipstream on Base, and v2 pairs by their
  reserves. It reads the newest peg run read-only and writes only `/var/lib/pos/stock-peg-quotes`. Nothing the site,
  the passport, the desk or the guard reads changes.
  - Only free public nodes, one Multicall3 per chain per run, at most 500 requests a UTC day; every 20 minutes rather
    than with the peg readings every 15, so a whole day of runs fits under that cap. A run that fails writes a
    status line and exits 0.
  - A pool an aggregator lists is quoted only when its factory names it back: a contract can claim any factory. It is
    quoted only for the token its own pair holds, and every chunk of one run is asked at the same block.
  - Sell legs are sized by the token's median pool price, so one pool's last trade cannot choose the size.
  - Host step once: install the unit and timer (`deployment/systemd/stp-peg-quotes.*`); it is in the cutover procedure.
- **The passport serves the life of every tracked pool of a token** (`latest.liquidity.pool_lives`): the same fields as
  `deepest_pool_life` for each pool the recorder tracks, alive and deepest first, at most 20.
- **A KyberSwap route names the stock's own pools** (`route.stock_pool_ids`): the swaps that take the token in or hand
  it out, apart from hops between other tokens.
- **PosGuard on Base Sepolia, testnet only** (Spec A v2 rollout, owner's go for the testnet, 18.12). The on-chain
  "safe to acquire" check is deployed on Base Sepolia for public testing before an outside audit. It is not on any
  mainnet and protects nothing yet. It reads Base's real B20 precompile; Coinbase's and Dinari's factories are not on
  Base Sepolia, so testnet stand-ins (`evm/guard/src/testnet`) are pinned in their place and labelled as such.
  `evm/guard/script/DeployTestnet.s.sol` deploys it and refuses any other chain; `evm/guard/scripts/deploy-testnet.mjs`
  runs the dry run, the deploy (the owner's keystore, its password typed by the owner), Sourcify verification and
  read-only checks, and writes `evm/guard/deployments/base-sepolia.json`. A forked suite reads the live deployment.
  `docs/guard-registry.md` says what the testnet shows and what it does not; "How we check" links to it.
- **PosGuard testnet operations on Base Sepolia** (Spec A §5). A beat job (`evm/guard/ops/beat.mjs`,
  `pos-guard-beat@.service`, two beater keys each every 5 minutes, its own user `posguard`, the key by `LoadCredential` only) that reconciles
  every intended halt at the safe head on two public nodes and beats only when all are on chain; any failure sends no
  beat and alerts. stp-health reads the beat and the beater's balance from the chain (`posguard:beat`,
  `posguard:balance`). The four drills are scripted (`evm/guard/ops/drill.mjs`) and recorded with transaction hashes
  on a public testnet page (`docs/guard-drills.md`). A deploy script for the example consumers (the v4 hook, mined to
  its flag bits through the canonical CREATE2 deployer, and the vault). Host steps in `deployment/GUARD-OPS.md`.
  Testnet only.
- **/pricing and /terms** (18.12: x402 catalogues check for both, and both answered 404). /pricing lists every paid
  call with its price, read from /openapi.json's `x-payment-info`, which is built from the same x402 configuration as
  the 402 answers. It also gives the free minute and what each call costs, from the rate limiter's own constants, says
  how to pay (x402 on Base, linking the pay-per-call how-to), and lists the 30-day key as planned and not on sale yet.
  /terms is `docs/legal.md`'s own page, word for word, at its own address, and `/legal` now redirects to it (301). Both
  are linked from the footer (Company: Pricing, Terms, which replaces Legal) and listed in the sitemap and llms.txt.
  /openapi.json gains `info.termsOfService`.
- **A privacy policy at /privacy** (owner, 18.12). One short page: what the site keeps about a visitor and for how
  long, with the long account still in Legal. Linked from the footer beside Legal, listed in the sitemap and llms.txt.
  - Every claim on it is tied to its source by `apps/privacy-page.test.mjs`: the log fields to the nginx log format,
    the days to logrotate, the browser claims to the CSP and the front-end scripts, the counts and the Telegram bot to
    their modules, partner keys to `apps/partner-keys.mjs`, errors to `apps/error-report.mjs`. A lock per source.
- **Who the agents are: a read-only audit script** (owner, 09.12). `scripts/audit/real-agents.mjs` reads the visit
  counter's `mcp` and `api` rows and the 30-day agent store on the host and says, per day, how many callers only
  scanned (protocol only, or one request), how many asked about a token, and how many asked before a trade
  (`simulate_buy`, `check_before_buy`, `/simulate`, `/check`). Aggregates only: no pseudonym, address or user agent
  is printed, and app names only from the known list. Its output is a result and is kept out of git.
- **/record says what we said then and what turned out, and how to check it without our word** (owner's strategy,
  21.12). Four parts join the hub, each computed when the page loads from what the service already keeps, with no new
  endpoint:
  - **A past day, asked again**: a plain form on the free `/api/archive/at`, one address and one day, answered as the
    archive recorded that day, with the day's anchor.
  - **Our wrong answers, every day**: the latest public exam as it reported itself, its wrong answers and the tokens it
    got no answer for, with a link to the reports; when no fresh result is read, it says so and shows no figure.
  - **Check what we signed**: keeping a receipt, the verdict key file (linked only while the host signs), the EAS
    attesters and verifying an anchor, with the gap said plainly: a test key, on a test network, no outside audit.
  - **What changed, and what we do not hold**: the changelog, the signed verdicts' known limits and the threat model.
- **Robinhood Chain: price impact measured when KyberSwap names no block, and on routes across pools** (22.12). When
  KyberSwap's hops name no block, the pool's mid is read at our own pinned head, but only while that head's own time is
  within 15 s of the quote. Such a quote gets its own basis, `single_pool_mid_at_head`, and check_before_buy's
  evidence says "mid read at head, quote block unknown". A route across pools is measured against the route's own mid
  (`route_mid`, or `route_mid_at_head`): the sum over its splits of each split's input times the product of its legs'
  pool mids. Every leg's pool must be confirmed by a known factory, or be a hookless v4 key, and every pool that trades
  the stock must be one that pool life tracks; one leg short of that, and the impact stays unknown (`no_mid_at_quote`).
  - `impact_basis` and `premium.price_impact_basis` gain `single_pool_mid_at_head`, `route_mid` and `route_mid_at_head`.
  - Against a mid read at our head, the age of the pool state the quote was priced on is unknown. So in check_before_buy
    a price within the limit holds only with this wallet's dry run succeeding, judged on the tokens that dry run actually
    credits against the same mid (else `unknown`, `mid_at_head_unbacked`); the dry run runs at the mid's own block, and
    one more than two blocks from it is `unknown`, `mid_dry_run_apart`;
    and a price more than 0.1% under that mid is a stale quote, never a zero impact (`unknown`, `mid_at_head_stale`).
- **Node calls counted by service and method** (node budget, 14.12: the provider bills one key for every service).
  Every service that asks a chain node counts its JSON-RPC calls where they leave the process
  (`scripts/lib/rpc-usage.mjs`), one per batch item, by method, under `paid` (a node the host names in its environment)
  or `free`, never with a URL or a key. Each collector run writes one `[rpc-usage]` line when it exits; stp-web writes
  one an hour. See [deployment/STATS.md](deployment/STATS.md).
- **/scan shows the company's logo on an original card** (owner, 20.12). A holding on its issuer's own list now carries
  the company's mark beside its ticker: the issuer's own image of the share (Coinbase's list first, then Ondo's,
  matched by ISIN), resized to 64×64 and written again as a plain PNG, so nothing of the source file is kept but its
  pixels.
  - Only on an original card. A look-alike, unlisted or unknown token never wears a logo, on the server's line or on
    the page: a real company's mark on a fake would lend it credibility.
  - The logo travels inside the scan's own line, as an inline image: the page asks no host for it, not even this one,
    so no request ever says which stocks a scanned wallet holds.
  - No logo known: the card keeps its plain look. The API's and MCP's scan answers are unchanged.
  - The logos are refreshed by `node scripts/stocks/fetch-logos.mjs`, which fetches only from the issuers' own image
    hosts. The marks belong to their owners and stay out of the public copy of this repository, where every card keeps
    its plain look.
- **stp-health: "nginx config behind the release"** (owner, 18.12). It compares the sha256 of the live nginx site file
  with the release's `deployment/nginx/proofofstock.xyz.conf`, reading both and changing nothing. When they differ it
  alerts (medium) with the install steps. A file it cannot read is named among the things not checked, never taken
  for a pass. `deployment/RELEASING.md` now says a release that touches `deployment/nginx/` needs the install step.
- **/scan shows each original's value and health.** Under every original holding the page shows:
  - **Value** and **price per token:** the amount times the issuer's own price per token (Coinbase's NAV, the middle of Robinhood's quote), with that price's source and time.
  - **Pool vs issuer price:** the deepest pool's price against that issuer price per token. It is not a premium to the share, and the page does not call it one.
  - **Reserve report:** the issuer's last reserve report date, or "No machine-readable reserve report from" the issuer by name.
  - **Status:** any pause, halt or pending split the issuer's list reports, with the list's time.
  - **On chain:** a pause the token contract reports on Base, with that read's own block and time, never the list's. A pause that could not be read is "Not checked" with the reason, never "not paused". A pause only an older read saw stays a warning, with that read's time, said as not re-read.
  - A halt the issuer's feed does not report, or reports while not current, is "not checked"; a halt that is read carries the feed's own time, and a price feed dated ahead of now past the usual clock skew is not used for anything: no value, no pool comparison, no halt. A pending split is "none" only when the token's own record on the issuer's list says none in the list's own words; a 0 or a missing value is "not checked". A finding never hides the other checks: found, clear and not checked are shown side by side. "No pause, halt or pending split" appears only when every one of them was read, and a found pause never hides a check that was not.
- Every number names its source and its time. A number that cannot be given says why and is never shown as 0.
- The rules are the passport's own (`apps/scan-health.mjs` reads the token's passport):
  - An issuer price held while the market is open gives no value and no pool comparison.
  - A stale pool reading gives no pool comparison.
  - A list that does not report pauses is "not reported", never "not paused".
  - A passport that cannot be read says halt and pauses are unknown, never "not halted". A price or reading with no time gives no number.
- A passport that throws or never answers leaves the scan whole: that original says so, and after one wait the scan's other originals do not wait again.
- No issuer on the chains /scan reads publishes a machine-readable reserve report today, and the page says so by name.
- The same block is `holdings[].health` in `POST /api/scan_wallet` and the MCP tool `scan_wallet`.
- Held by `apps/scan-health.test.mjs` (with `tsc --strict`), `apps/wallet-scan.test.mjs`, `apps/scan-page-browser.test.mjs`, and the locks `scan-price-health`, `scan-price-health-page`, `scan-price-health-copy` and `scan-price-health-wiring`. Real passports from `buildPassport` hold every note and recorder refusal to its reason. Every holding is judged again against the issuer lists just before the scan's last line, so neither the page nor the answer for a program says "listed" from a list that went stale during the scan; health reads stop when the scan's time runs out. A record whose trust or hold changes during the scan is shown as it is when the answer is built. A price the issuer holds while the market is closed gives no value (a halt it reports is still shown); a pool the passport calls frozen or inactive gives no comparison; transfer rules that refuse an ordinary wallet or a venue are shown as a finding. A pause on chain is "none" only from a contract read that came out whole; transfer rules not read are shown as not checked. One scan reads at most 20 passports; an original past that, or confirmed only at the scan's final check, shows its health as not checked, with the reason. An issuer price with no age of its own gives no value, and only a priced, current feed is read as "not halted". A token whose issuer's contracts are not read for pauses says so. The time label names the session (pre-market, after hours).
- **Guides** (search work, 17.12): six pages under `/guides/` that answer the questions people type about tokenized
  stocks: which ones are authorized by their issuer (with the Impostor Report as the public list of tokens that are not),
  how to tell if one is authorized by its issuer, the issuers compared (Coinbase, Robinhood, Ondo, Dinari, xStocks),
  what a look-alike token is, where to find a stock token's contract address, and what can be checked about a tokenized
  stock on Base. Their JSON-LD carries the text the page reads, never markdown. Each opens with a direct answer, links the issuers' own sources, says the day it was checked, and carries
  its FAQ as FAQPage JSON-LD beside an Article or HowTo node. Linked from the footer (Product → Guides), the docs home and
  llms.txt.
- **A security page at /security** (owner, 20.12). SECURITY.md is the one text: the site serves it at /security and
  /docs/security.md, the footer links it beside Terms and Privacy, llms.txt and the sitemap list it, and
  /.well-known/security.txt names it as its Policy. New sections say what the authorized penetration tests covered and
  found in words, what no one outside has audited (the service, the method, the guard package, the signed verdicts),
  how answers treat a token's or a registry's text (data, never instructions) and where a wallet you send goes.
- `/about`: what Proof of Stock is, who it is for, what it never does, how it decides, how to check it, what it keeps
  about you, what it costs (linked to /pricing) and how to reach it. It says who may buy tokenized stocks, and where, is
  in each issuer's own terms, linking the issuers' pages. An AboutPage in its JSON-LD; in the sitemap and in the
  footer's Company column; `/about/` moves to `/about`.
- Three guides: a tokenized stocks glossary (each word a DefinedTerm at its own anchor, in a DefinedTermSet), why an
  agent checks before a trade, and who needs a pre-trade check. Each is in the guides index, the sitemap and llms.txt.
- **Docs pages say when they changed and where they sit** (SEO work, 22.12). Each docs page shows a trail above its
  title (Proof of Stock, Docs, its catalog, the page) and the day of the release it came with, as a `<time>`. Its
  JSON-LD carries the same trail as a BreadcrumbList and that day as `dateModified`, the same day as its sitemap
  lastmod; there is no publication date, since none is kept. The catalogs on the docs home have their own anchors.
- **The changelog as an Atom feed, at `/changelog.atom`** (SEO, 23.12). One entry per dated release, newest first, at
  most 20, each dated by the changelog and linking its own heading on `/docs/changelog.md`; the unreleased section and a
  release dated after today are not entries, and with none to show the route answers 404 rather than an empty feed. The
  author is the organisation. Every page that takes the site's head tags names it with
  `<link rel="alternate" type="application/atom+xml">`, and llms.txt lists it. Tests: `apps/changelog-feed.test.mjs`.
- **Numbered closed enums for signed statements** (owner, 12.12 trust rigor; first step of the paid Stamp, 17.12).
  `evm/core/stocks/signed-enums.mjs` gives every verdict, action, coverage, session, issuer and answer code a number
  that never changes. It also says which codes may be signed, and with which verdict and action: `allow` only with
  `listed`, and `unknown` only with `no_verdict` or a deny from a code none of whose denials rests on the issuer lists (none
  today: `buy_denied` is never signed with `unknown`). `coverageComplete` says whether a statement names every issuer
  list of its chain, which definite coverage needs; `CHAIN_ISSUERS` is stored in the order a statement names them. A frozen copy in
  `apps/signed-enums.test.mjs` makes the numbers append-only, and `docs/reference/signed-enums.md` publishes them.
  Nothing is signed yet.
- **Signed verdicts, test stage** (owner, 17.12). `/verify`, `/api/check_before_buy` and the MCP tools
  `verify_stock_tokens` and `check_before_buy` can add a `signed_verdict` when asked (`signed=1`, optional `nonce`):
  an EIP-712 statement of the answer, signed with a test key whose address is in `/.well-known/pos-verdict-keys.json`.
  Off unless the server turns it on. Not asked for (or `signed` false / 0 alone), every answer is unchanged; asked for
  while it is off, a 400 (MCP: -32602) that names `signing_off`, before any payment. Every description of the key says
  it is test-stage.
  - closed enums for verdict, code, action and coverage, a fixed notice, a validity window of at most 300 seconds, the
    block and the hash of every issuer list the answer was decided against
  - `scripts/verdict-check.mjs` checks one with closed exit codes, 0 only for a valid `buy_ok` and 5 for a valid
    statement that does not allow a buy; `--expect-buy-ok`, `--expect-nonce` and `--allow-test-keys` (a test-stage
    key is exit 3 without it), and `VerdictVerifier.sol` shows the same check in a
    contract
  - golden vectors in `evm/core/stocks/verdict-vectors.json`, signed by a published test-only key the server refuses
    to use
- **Known limits, signed verdicts:** a signature proves we said it, not that it is true; the test key is held by the
  web process, and the key file is served by the same host; a statement without a nonce can be replayed until it
  expires; a wrong issuer list is signed as faithfully as a right one; a look-alike is not signed yet (its code is not
  read, so no block names it); the key file lists the current key only.
- **`simulate_buy` runs the sale too** (owner, 09.12). With a wallet, the dry run now executes, in one simulated block
  after the buy, an approve of the router and a sale of the amount the buy actually left in the wallet (a balance
  delta, never the quote), unsigned, through `eth_simulateV1`. `simulation.sell_leg` reports the venue, router, pools,
  amounts in and out, gas and the revert reason, and the token's buy, sell and wallet-to-wallet transfer tax measured
  separately by plain transfers in a second block. A sale that reverts is `would_revert` / `sell_reverted`; one that
  cannot be simulated is `unknown`, never a pass.
  - `check_before_buy` denies a wallet's dry run whose sale reverts (`simulated_buy`, reason `sell_reverted`); the
    guard's example agent stops on it too.
  - **One block for every leg.** On Base the dry run executes at the block Aerodrome's quote was read at (when the
    node still has it), with block overrides for the next block's time and the block's own base fee;
    `simulation.block_basis`, `head_time`, `block_overrides` and `quote_age_s` say which block and how old the quote is.
  - **`legs`**: four entries (buy and sell, quote and dry run), each with venue, pools (Kyber's `route[][]`), block,
    amounts, impact, tax, gas, success and error. A leg that was not run says so; it is never silently the verdict.
  - **`sizes`**: the asked size beside a small reference size, and `max_fit_usd` from a bounded search on the same
    venues (at most four RPC probes on Aerodrome, at most four aggregator calls with any Kyber leg, through the same
    per-second permits, after the dry run). `STP_SIZE_SEARCH=off` turns it off.
- **A `halt_changed` signal** (sourceless-checks audit, 15.12). The signals feed now says when the issuer halts trading
  in the share behind a token, or ends the halt, once two readings in a row agree. Robinhood Chain only for now: it
  comes from Robinhood's `isTradingHalt`. Coinbase publishes no halt field, so Base has none until a source exists.
- **`minted_basis` on verify, passport, simulate_buy and the token lists.** It is `reported` or `not_reported`. Where
  the issuer publishes no supply (Robinhood, Ondo, Dinari), `minted: null` now says why, and a reader does not have to
  guess.
- **What each check rests on, per chain** (`evm/core/stocks/sources.mjs`). Every check_before_buy rule, simulate_buy's
  chain-only context fields and the issuer fields of verify and the passport each declare `checked`, `not_reported` or
  `not_applicable`, per chain or per issuer. A source lock in the test suite fails when a rule holds on a basis its
  chain does not declare, or holds once its source is taken away.
- **A weekly field sweep** (`scripts/stocks/live-field-sweep.mjs`, a step of the release). It asks the live site as a
  free client, at most 40 requests, for tokens of every issuer on both chains. It prints per tool and chain the fields
  that are always null, always empty or always the same. The output stays local.
- **The signed Stamp's format, its signing and its verifying, as a library** (owner, 17.12: the paid Stamp; the
  signed-verdict standard of 12.12). `evm/core/stocks/stamp-eip712.mjs` is EIP-712 hashing and low-s secp256k1 signing,
  checked against the EIP's own example byte for byte. `evm/core/stocks/statement.mjs` is the Stamp:
  - its types, with no free text signed;
  - rules R1 to R10, refused by the signer and rejected by the verifier through one function;
  - a verifier with exit statuses 0 to 3 and a closed list of reasons, in `current` and `record` modes.
  - nothing signs a bare digest: the module signs typed data only, and every signer refusal is a closed reason;
  - a verifier called wrongly (no key set, a clock that is not a number, a mode it does not know) answers `bad_call`,
    never valid.
  Golden vectors are signed by a public test-only key. Nothing is served or signed with a real key yet.
- **The Stamp signer, its unit and the owner's steps for the key** (owner, 17.12). `stp-signer.service` runs
  `scripts/stocks/stamp-signer.mjs` as its own user, with no network (Unix socket only), the key by `LoadCredential`
  from `/etc/pos/stamp.key`.
  - It signs only the structured Stamp request, with every rule checked again, issued now, under a cap a minute
    (`evm/core/stocks/signer-core.mjs`). It never signs a digest it is handed.
  - Before it answers, it appends each signature to a daily log of four fields and syncs it.
  - The site's client is `apps/stamp-signer-client.mjs`. It hands out only a Stamp that verifies against the
    published key set and says exactly what was asked; any other answer is `not_verified`, never passed through.
  - The published key set is `evm/core/stocks/pos-verdict-keys.json`, empty until the owner's key is added by a
    reviewed PR.
  The owner's steps are in `deployment/STAMP-SIGNER.md`: one command makes the key on the host (`root:root 0600`,
  only the address printed). The layout test now admits a third credentialed unit, by name, with no network.
- **`scripts/receipt-check.mjs` checks a Stamp** (owner, 17.12; TZ §0.5). It checks the signature, the key against the
  published key set, every rule, the expectations (`--expect-token`, `--expect-chain`, `--expect-nonce`) and the
  expiry. It runs `--current` (expires) or `--record` (never expires). It also checks that the free receipt inside is
  the one the statement signs, about the same token.
  - The key set comes from the pinned URL, from `--keys <file>`, or from the shipped copy with `--offline`; never from
    the file being checked.
  - Exit codes are shared by every format: 0 valid, 1 invalid, 2 expired, 3 unknown key, 4 could not check.
- **/status shows every part, not only the two registries** (owner, 09.12). Per chain: the co-issuer lists (Dinari on Base, Ondo on Robinhood Chain) with their count, last read, freshness, who confirmed the list and the last read failure in its title; on Base the B20 transfer rules (tokens read, split open, restricted and paused, and whether both RPC operators of the pair answer); and the node operators that answered, by operator name only. A new block, "Lists, feeds and proofs": the issuer tokens, summed by the front card's own function so the two never differ; `/denylist.json` and whether it is given; and the newest daily seal written on Base, its transaction linked, with the same day's Bitcoin state (pending, or confirmed against a block header); and the health checks: when our own health pass last finished (`/api/status/heartbeat`), watched from another host every 5 minutes, running late past one and a half passes and not updating at the age the watchdog alerts. A block whose source cannot be read shows a dash and why, never an old number as fresh.
- **One agent count on /status.** The usage block leads with the count the front card and `/api/status/agents` give labelled "AI bots, N d": programs that called our API or MCP, AI agents, catalogs and scanners, up to 30 days; the apps that named themselves, the agents that called an MCP tool and the programs that called the API are a labelled breakdown under it, folded, which says why its numbers differ.
- **/api/status fields for it**, documented in `docs/reference/http-api.md`: `co_lists[]` gains `count`, `read_at`, `confirmed_by`, `last_error`, `last_error_at`; each chain gains `lookalike_feed`; `factory_check` gains `operators`; Base's `b20` gains `last_ok_age_s`, `heads` and `transfers`. A read failure is said as a kind (timed out, rate limited, two nodes disagree), never its raw message.
- **The front page terminal takes `scan 0x…`, `widget` and `guides`** (owner, 18.12). `scan 0x…` (with `base`,
  `robinhood` or `both` after it if you like) scans a wallet through the route /scan uses, with the same free budget, and
  draws the answer as lines with a link to /scan. The wallet goes in the request body only: not in the page's address,
  not in any other request, and the counter gets the kind `scan` alone. A bad address, a busy chain, a scan past the
  free minute or a route that refuses each get a clear line. `widget` prints the snippet /widget shows, with its pinned version and SRI hash,
  from the same source on the server. `guides` lists every guide with its link. `help` names all three. The hidden
  commands stay hidden.
- **Each share's page has its own link-preview picture** (owner, 17.12). `/token/NVDA` now names
  `/token/NVDA/card.png` as its `og:image` and `twitter:image`: the ticker, the verdict on the issuers' lists
  (listed, partly paused, paused, on hold), the look-alikes flagged and the day that verdict was first drawn.
  - Drawn once per verdict and kept on disk under the verdict's signature, which the link carries, so a changed verdict
    is a new link and an unchanged one is never drawn again. The price is left out on purpose, so it never redraws.
  - At most 20 fresh drawings a minute. Past that, or without the picture's assets, the site's shared picture as before.
  - No contract address is drawn: a shortened one can be matched by a vanity address, and a screenshot of the card would
    then vouch for a fake. The address stays on the page, where it can be copied.
  - "None flagged in the last 14 days" is drawn only when every chain's issuer list and every chain's look-alike list (younger than
    three hours) was read; otherwise the line says not checked and the badge is never green.
  - A picture lost from memory or disk is drawn again at most once every ten minutes per share.
- **A weekly Impostor Report digest, drafted for the owner** (`scripts/outreach/impostor-digest.mjs`): the post in
  English and Russian, and an X card (1200 × 675) and a square card (1080 × 1080). Every figure is read from the live
  `/api/impostors` and `/impostors` when it runs, the day is stamped on it, and it writes outside the repository. It
  never posts.
  - Each chain's list must be under 48 hours old when the issue is built; an older one, or a chain missing from the
    answer, is named as not read and left out. Buyers are never summed across chains (one wallet on both would count
    twice): the largest chain's, as a lower bound. An issue is written whole into its folder or not at all, and one
    already there is never overwritten without `--replace`.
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
- **The wallet scan is counted** (owner, 21.12). Every scan, from `/scan`, `POST /api/scan_wallet` or the MCP tool
  `scan_wallet`, adds to its UTC day: how many scans by source, by chain and by outcome (a look-alike found, clean,
  unknown), how many were our own wallets, and how many different wallets were scanned. The different wallets are
  counted through a keyed hash whose key is made at random for each day and held in memory only; only the number is
  kept, never a hash.
  - Of each scanned address only its last four hex characters are kept, with the day, the source and the chain, for
    the private `/stats` list. No outcome beside a row. The full address is never stored.
  - One file a day in a directory of its own that only the site's service can read (`/var/lib/stp-wallet-scans`,
    `apps/wallet-scan-log.mjs`), deleted at 360 days, checked every hour. A scan counts in memory; a timer writes the
    file at most every 30 seconds, never on the request path, and a stop writes what is left. A write that fails is
    tried again on the next tick, a write still running after 60 seconds is given up and tried again, and neither
    ever holds the hourly delete; `/stats` only reads. A day file that exists but cannot be read is never overwritten:
    that day is counted in memory only.
  - `/stats` has a "Wallet scans" section on its Visits tab with these counts and the latest scans as `…2b07`.
  - `docs/legal.md` says what is kept; every place that said a scanned wallet is not stored now says the full address
    is not stored.
- **Scan a wallet** (owner, 17.12): a new page, `/scan`, and an entry to it on the right of the top bar on every page.
  A visitor pastes a Base or Robinhood Chain wallet address and sees, for each tokenized stock the wallet holds,
  whether it is the issuer's own token (on the issuer's list) or a look-alike (on our published list), with the
  wallet's verdict on top: everything original, a look-alike found, something we cannot vouch for, or nothing held.
  - `POST /api/scan` reads, on the chain, the wallet's balance of every token on the issuers' lists and the look-alike
    list (Multicall3 at one block, on the node simulate_buy uses), then answers each holding as
    /verify does. The answer is a stream of JSON lines written as the work is done; the page draws from those lines.
  - The wallet travels in a JSON body only, never a URL; it is in no answer line, no log line and no visit row, and
    nothing keeps the full address. The visit counter records the page view and how a scan ended, as a kind.
  - Free: a scan costs 15 units of the free minute; past it, a 429 to wait a minute, never a payment.
  - A chain whose lists or node cannot be read is not scanned and is said so, never called clean. A token we have
    never seen is not read, and the page says how many contracts were.
  - Still under `prefers-reduced-motion`; fits a 320 px phone.
- **Scan a wallet, for agents** (owner, 17.12: open it to agents): `POST /api/scan_wallet` and the MCP tool
  `scan_wallet` run the same scan and give one JSON answer: `wallet_verdict` (clean, lookalike, mixed, empty) and, per
  holding, the ticker, the token address, `listed` true or false, the amount and, for a look-alike, the real token's
  address. Metered like any API route (15 units of the free minute, then a pass where passes are sold, or a partner
  key); no chain scanned is a 503 and the units go back. The wallet goes in the JSON body only: a GET that carries one is
  refused with the reason and nothing in the URL is said back. The full address is not stored, logged or sent to the visit counter,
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
- **Wallet watch in @ProofofStockBot** (owner, 22.12), shipped off: `STP_WALLET_WATCH=on` in the bot's environment
  turns it on; until then `/watch`, `/unwatch`, `/list` and `/stop` answer "Wallet watch is coming soon."
  - In a private chat, `/watch 0x… [base|robinhood|both]` (both by default) scans the wallet once and answers with a
    short summary ("Watching 0x…1234 on Base: 3 originals, 1 look-alike."). From then on the bot writes, unasked, one
    short line and a link when something about the wallet's tokenized stocks matters: a look-alike found (by the
    daily scan), or, for an issuer's token it holds, a trading halt, a pause on the issuer's list or by the token's
    contract (each with a line when it ends; a mint or burn entry on the list said as that, never as a paused token), a
    multiplier change announced or made (a split or another corporate action, one alert per action), the token no
    longer on the issuer's list, or an alertable crossing of the signal feed's premium line. Facts only, never advice; the
    texts are closed templates that name only the issuer's ticker, never a token's own text. An alert Telegram does
    not take for now (a 429, a 5xx, a timeout) is not lost: sends wait out its `retry_after` (an hour at most) and the
    same facts are read again; one Telegram refuses for good (a 400, or a 403 that is not a
    blocked chat) is skipped and logged, while a 401, 404, 408 or 409 holds the sends like a 429; sends are paced to
    Telegram's limits.
  - The events come from the signal feed and its thresholds as they are; they are matched against the holdings kept
    from the last scan, with no node call. Scans: one on `/watch`, then one a day per wallet, spread over the day.
    Caps: `WATCH_MAX_WALLETS` (200), `WATCH_PER_CHAT` (3), `WATCH_SCANS_PER_HOUR` (20); past one, "The watch list is
    full, try later."
  - stp-web serves the bot two routes on the loopback only, refused as a plain 404 to anything that came through
    nginx: the scan (not metered, not kept in the scan log) and the live signal feed. The watch's node calls are counted
    under their own `[rpc-usage]` service name, `wallet-watch`, in stp-web's journal (`asService` in
    `scripts/lib/rpc-usage.mjs`).
  - Kept in `/var/lib/stp-wallet-watch` (the bot's StateDirectory, 0700: readable by the bot's service account and
    the server's administrator; every other unit runs blind to it; in no backup): the full address, chains, holdings and sent alerts per watch; per chat a keyed hash and the chat id
    encrypted (AES-256-GCM, keys in the bot's own state directory). `/unwatch` and `/stop` delete at once; 90 days
    without a command deletes, with a warning 7 days before; a chat that blocks the bot is deleted. No address or chat
    id in any log line. The owner's daily Telegram line (`STP_TG_OWNER_CHAT`) is counts only. legal.md and /privacy
    have a "Wallet watch" section: the one exception to "the full address is never kept", for this opt-in only.
- **A watchdog on the other host, and a timer that stops firing is an alert** (owner, 09.12: shout in Telegram as soon
  as something breaks). Every alert ran on the production host, so a host that was down or frozen said nothing.
  - `watchdog-pos` on the second server asks the site from outside every 5 minutes: the home page and
    `/api/status/heartbeat` must answer 200 (two failed runs in a row: "site down"), and the time `stp-health` last
    finished a pass must be under 35 minutes old ("<host> silent N min", the host named on the second server). Once an hour while it lasts, RESOLVED once,
    recorded only once Telegram took it. One file of node built-ins (`scripts/watchdog/watchdog.mjs`).
  - `/api/status/heartbeat` serves that time and its age, nothing else; `stp-health` writes it as the last thing of a
    pass.
  - `stp-health` tells, at once, a `stp-*` or `pos-*` timer that is enabled but not active, or that last fired more than
    twice its own interval ago (`timer:<name>`), the interval read from systemd itself.
- **The widget: the issuer's verdict as a card on a partner's own token page** (owner, 17.12). One script tag,
  `<script src="https://proofofstock.com/widget@1.js" …>`, and a `<div data-pos-widget data-chain="base"
  data-ticker="NVDA">` (or `data-address="0x…"`) give a compact card: Issuer-listed, Imitates X, Not in the registry,
  or amber when the issuer list could not be read or was not read lately (never green on old data); the issuer, the
  time of the check, the full checksummed address with a copy button, and for a ticker the look-alikes first seen in
  the last 14 days, counted and linked. Dark and light, from 280 px up.
  - Isolation: each card is a sandboxed iframe of ours (`/widget/frame`), sent with no referrer, under its own CSP
    (one inline style and one inline script by hash, nothing else loads, `frame-ancestors *`). The script reads only
    its own `data-*` attributes, adds no global, fetches nothing itself, sets no cookie and touches no storage. A host
    under a strict CSP allows `script-src` and `frame-src` proofofstock.com.
  - `/widget.js` is the current version and `/widget@1.js` the pinned one, both sent to any origin; the SRI hash is in
    `docs/how-to/embed-the-widget.md`, held to the served script by a test. The same verdict as JSON at
    `GET /api/widget`. Both routes have their own limit per client (240 a minute), outside the API's free minute.
  - `/widget`: the snippet to copy and live cards. The kill switch blocks `/widget/*` with the other verdict routes
    (the Cloudflare Worker needs a redeploy to pick that up).
- **A Telegram message to the owner for every paid pass** (owner, 15.12). Whenever a pass is granted against USDC that
  reached the payee (our own settlement, Coinbase's facilitator, a payment found on chain, a late settlement
  reconciled), the owner gets one message within about a minute: "💵💵💵 Payment received: 0.01 USDC, a 10-minute pass
  (600 units a minute), our own settlement, ref <ref>". Never for a payment refused or not known; never the payer's
  address or the transaction, only the ref the reconcile record already uses. The paid-pass module is pinned to a new
  copy that calls an `onPaid` hook once per grant, with the amount from the settled Transfer.
  - stp-web, which holds no bot token, appends each event to a local outbox (`STP_X402_PAID_OUTBOX`,
    `/var/lib/stp-paid`); the public status does not carry it, since a payment's time and amount would name its payer
    on chain. `stp-paid-alert.timer` sends each once through the existing alert bot and keeps what it sent by ref, so a
    restart, a second line or a re-run never repeats one. Its own kind in the severity table (💵), not an alarm.
  - Outside audit, 15.12: a ref is recorded before its message goes, so a sent record that cannot be written sends
    nothing instead of the same payment every minute; Telegram refusing five runs in a row fails the unit; the outbox
    is trimmed of what was said, and walled off from the Telegram bot like the payment ledger. An async hook's
    rejection is caught; a grant that names no route reads as unknown; the site writes one line per ref.
  - Outside audit, 15.12, third pass: an amount not read from the chain is said as "amount unknown", never the price
    asked; the record of alerts sent is walled off from the Telegram bot as well; each ref is in the journal before
    its message goes.
  - Host step once: install the new unit and timer, the changed stp-tg-bot unit, and the token drop-in (deployment/ALERTS.md).
- **What each payment was for** (owner, 22.12). The owner's payment alert now says which route or MCP tool asked for
  the payment and the kind of client (a short name from a closed list, such as `x402-fetch`, `curl` or `browser`,
  never the User-Agent itself). When a pass ends, a second line says how it was used: units of the pass's total and
  its top routes ("Pass ended: used 180 of 6000 units over 15 calls: 12 simulate, 3 mcp scan_wallet. Client:
  x402-fetch"). A 30-day key or case payment has no window: its one line says how the paid request was answered.
  - Per payment the site keeps time, price, kind (pass, history, key30, case), trigger, client family, the payer's last
    four hex characters (`own` for our own wallets), the settlement transaction (public on chain) and a pass's use
    counters, in `payments.json` beside the payment ledger, for 360 days. Never an IP, a client key, a User-Agent or a
    full address. Written whole through a fresh temporary file, never through a link; a file that cannot be read is
    left as it is.
  - Each end line goes once: its record is marked and written before the line goes to the outbox, and the line has its
    own ref in the sent record. A pass that ends while the site restarts gets its line on start (marked partial after a
    stop that was not clean); a live pass is found again after a restart by its end time, never by a stored key.
  - /privacy says what is kept for a payment and for how long.
  - /legal says the same, in its own section and in the 30-day key's: the record keeps the settlement transaction,
    which names the paying wallet on chain; the owner's Telegram copy carries no wallet or transaction. A trigger or
    route is only ever one of the site's own names (scripts/lib/payment-names.mjs), never a path a caller chose.

### Changed
- **The Telegram bot is in sight, not only the footer's robot icon** (owner, 17.12). "Check a token in Telegram" beside
  "Connect your agent" in the landing's hero (a text link; "Telegram bot" on a phone, so it stays on the button's row);
  "Check a contract in Telegram" in the Impostor Report's share row (not in a single case's); "Check <TICKER> in
  Telegram" under each `/token/<TICKER>` page's look-alikes, a deep link `t.me/ProofofStockBot?start=<TICKER>` (a dot
  goes as `_`: `BRK_B`); and the docs' Quick start. No text promises an alert the bot does not send.
  Lock: `apps/tg-bot-visible.test.mjs`.
- **The bot answers a deep link** (owner, 17.12). `/start <payload>` is answered exactly as the ticker or the address
  sent as a message (`_` read back as a dot). A payload outside Telegram's own rule (A-Z, a-z, 0-9, `_`, `-`, up to 64)
  gets the help, asks the API nothing and is never echoed; usage still counts it as `start`.
- **The landing's live example names no US session** (owner, 12.12). Its sentence is the answer's own lead rebuilt
  without the session's lines (no "market closed", after-hours, pre-market or held reference); the gap and every number
  stay, and an answer that cannot be rebuilt shows no card. The picture of where the gaps open is labelled "the issuer's
  price stands still". The API and MCP answers keep their summary unchanged; `/now` and the token pages keep their
  per-token badge. New locks: `landing-no-session-card`, `simulate-lead-no-session`.
- **`passport` in `/verify` (single and batch) and in MCP `verify_stock_tokens` is always bound to the address checked**
  (`/?chain=<chain>&address=<address>`), listed or not. It was the ticker form for an issuer-listed token, which resolves
  by name and could open another token than the one asked about (integrator report, 10.12). The readable page by ticker
  stays for people and search, and is offered as the new field `page_by_ticker` on an issuer-listed token. A new field:
  a minor change.
- **Front page: the dry-run section is one short loop** (owner, 11.12: too dense; it should be understood in two or
  three seconds). One line on top: "Before your agent signs, we run the exact swap on chain, and show if it would fail."
  Under it the agent's buy goes in, the very swap is run on chain unsigned, and it would fill or it would revert (token
  paused, or wallet refused). The loop moves only transform and opacity, runs down a column on a phone, and under
  `prefers-reduced-motion` stands still on its last frame. The four cards, the formula-and-chain table and the proof box
  are gone; what they said is in one "How it works" expander, each sentence still held to the code by
  `apps/landing-dry-run.test.mjs`, and the receipt link stays. New lock: `tests/locks/landing-dry-run-anim`.
- **"Ask it from your agent" fits beside its card** (owner, 09.12: too much text next to the MCP card). The column keeps a heading, one lead line, the two usage counters in one line whose "How we count" links the 30-day agents to the API doc and the apps to /status (the agent definition is the counter's title, with "An agent is a program, not a browser." on screen), three short points, and the tool names under "13 tools", open by default so the column stands beside the card, with the Glama listing and the registry line. The steps for Claude (desktop, web), ChatGPT and npm are rows in the card; Claude has a row of its own with a copy-URL button.
- **A route we do not check is said as such, not as a passing failure** (outside audit, 07.12). For larger amounts KyberSwap splits the stable across venues, part of it through another token, and joins the paths again. `simulate_buy` refused that route as `quote_mismatch` and said "No quote could be read from the aggregator right now", so an agent asked again for a size that keeps getting the same route. Such a route is now `quote.reason: "route_unverified"`, still never priced, and the summary says the route for this size splits and joins again and that a smaller amount is more likely to get one we check. It is recognised only when its branches join up exactly; a branch that stops in a token no other path takes on, or paths that spend another amount than asked, stay `quote_mismatch`.
- **Look-alikes: the word list read against the registries, and a pool sweep that finishes in time** (post-deploy audit, 09.12). The word list that keeps a token named just a word-like ticker unpublished was checked against every listed ticker of four characters or more on both chains; listed tickers that are words, names or a stablecoin's (`USDE`, `SATS`, `YETI`, `LULU`, `ONTO`, …) joined it, with words a listing could become (`SPOT`, `GRAB`, `ALLY`, `BARK`) and coin tickers (`LINK`, `USDC`). `node scripts/stocks/ticker-words.mjs` prints the listed tickers the list does not hold; a release reads it. The pool sweep now has one deadline per run, checked inside a read too: the unit's share (`POOL_SWEEP_UNIT_MS`) is split among the chains where the sweep is on, and a test holds the sum over the unit's chains of every step's bound to its `TimeoutStartSec`, so the list after it is built on time and the cursor carries on next hour. A token one read did not answer goes into a retry queue, read first every run and named in an ALARM after a day of tries; before, the cursor passed it for good. The queue turns every run and holds at most `RETRY_MAX`. A kept token's first-seen time is its pool's block time, asked only for a token that resembles a listed one and inside the run's budget; when the node does not give it, the token is kept without a time and a later run fills it. So a backfill no longer shows an old copy as new. The kept-token ceiling stops the cursor and raises an ALARM instead of dropping tokens quietly. /verify, the denylist, the impostor list and the report import the one list of strong kinds instead of keeping copies; the Bankr skill, shipped alone, keeps its copy, held equal by a test. Mutation locks: `tests/locks/pool-sweep`, `impostor-name-and-symbol`, `strong-kinds-one-list`, `ticker-words`.
- **Who bought the fake: purchase days, not times, and only from 5 wallets on** (post-deploy audit, 08.12). `first_buy_at` and `last_buy_at` in `/api/impostors` and on a case page were block times to the second; with one buyer that is the wallet on the chain in one lookup. They are now the UTC day (`"2026-12-07"`), and `null` for a look-alike fewer than 5 wallets bought. The exact times stay in the collector's private state. The page applies the same rule again to whatever a row carries.
- **An Impostor Report case page is built once per 30 seconds** (post-deploy audit, 08.12), like the report: kept by every input of the page and the list's version, at most 256 of them and 16 MB in all, the least recently read dropped first; a case with `?show=all` (the whole table) is built each time and never kept (`apps/bounded-page-cache.mjs`). It was built on every request.
- `docs/legal.md` says what the modes of the private state are: `/var/lib/stp-impostor-buyers` 0755, each chain's directory in it 0700, the file 0600.
- **The five-minute refresh reads only what changed** (owner, 08.12, "the site feels sluggish"). The readings window (`evm/core/stocks/readings-window.mjs`) used to reread several days of full rows per chain every five minutes on the server's one thread, and every request in those seconds waited; it now reads only the lines appended since the last refresh, drops what aged out, and reads whole again only when a file shrank, was rewritten or gzipped. The case history and the pool events are not reparsed while none of their files changed, and the visit counter's past days are summarised once per process instead of at every `/status` and front-page rebuild. `readings-window.test.mjs` compares the incremental window with a whole read after every kind of change; `apps/refresh-skip.test.mjs` counts the reads.
- **The front page stops repainting itself while it sits still** (owner, 08.12, "the site feels sluggish"). The seal's ping and the wire's packet now move on transform and opacity only, which the compositor draws (a box-shadow ping and a packet moved by `left` repainted the whole page every frame, forever); the hero shield's idle sway writes its tilt at most every 66 ms, while a pointer is still followed every frame; the two faces the first screen is set in are preloaded with the stylesheet, at the very URLs it names, so a phone no longer swaps them in after the first paint and moves the hero by a line. `apps/landing-motion.test.mjs` refuses any endless animation that touches anything but transform and opacity.
- **MCP registry key replaced** (owner, 08.12): `deployment/mcp-registry-auth` carries a new public key, made by the owner on his own machine for `scripts/mcp-registry-publish.sh`; the earlier one lived only as a CI secret, which the publish no longer uses. Served the same on proofofstock.com and proofofstock.xyz.
- **Money rewards for security reports are paused** (owner, 08.12): from 8 December 2026, while the product changes fast. Reports are still welcome, answered, and credited publicly with the reporter's consent; reports received before the pause are paid under the table in force when they arrived. `SECURITY.md`, the threat model, "Check us" and the landing FAQ say the same.
- **The MCP registry name is `com.proofofstock/proof-of-stock`** (owner, 08.12), proved on proofofstock.com by `scripts/mcp-registry-publish.sh`; its `--deprecate-xyz` mode, run once, marks every version of the earlier `xyz.proofofstock/proof-of-stock` deprecated with a pointer to the new name.
- **/now: the issuer's tokens against the chain, for people** (owner, 07.12). One table per chain of every issuer-listed token with a current reading: the chain's price over the issuer's, both prices, the issuer price's age (called held when the market is closed), the deepest pool, when each was read and from where, and how many look-alikes of the token are flagged, as a count only. Sortable by gap, depth, ticker or time, in the browser. Every number comes from the same overview() as /api/overview, with no row limit; no word of advice. A Now tab after Home, and /now in the sitemap.
- **A release protocol** (owner, 05.12): `deployment/RELEASING.md` lists everything we publish outside this repository, what moves each, when, and what tells us it is late, with the steps of a release and what to do for each `stale:` alert. A release is cut every Monday.
- **One command for a release's files**: `node scripts/release.mjs <x.y.z> --summary "..."` moves `package.json`, `package-lock.json` and `server.json` together, turns `[Unreleased]` into the dated release and adds README's table row; `--notes <x.y.z>` prints the section for the GitHub release, `--guard-bump <x.y.z>` moves the guard alone. It refuses a version not above the current one and an empty `[Unreleased]`, and never commits or publishes.
- **The guard's shipped files are locked to its version.** `packages/proofofstock-guard/shipped.json` records a hash of every file npm ships for the guard's version (`package.json` and its `files`), and CI fails on a change to one of them under the old version, so a change waiting behind an old number no longer escapes the npm check.
- **`stale:github-release`**: `stp-health` alerts when the public repository's latest GitHub release stays below the deployed `server.json` for more than 3 days, or there is none.
- **Open the issuer's token in an exchange** (owner, 07.12). On /now and on the passport card, an issuer-listed token on Base opens in Uniswap (by the link Uniswap documents: USDC in, the issuer's address out, on Base) and in Aerodrome, as before. The links are built only from the issuer's list address, for a minted token, and each is parsed back and must be exactly the exchange's documented form, or none is shown; a look-alike never gets one. Robinhood Chain gets no link until an exchange documents one for it: a button copies the issuer's address, and the page says why. Beside the links: "Coinbase tokenized stocks are available only outside the US; you buy in your own wallet." The site still builds no transaction and connects no wallet.
- **Search understands ordinary queries** (07.12). "buy space x" and "buy spacex" found nothing, though SpaceX is listed as SPCXc on Base and SPCX on Robinhood Chain: the search matched only a ticker, an ISIN or a word of the legal name. Now, in `/api/find`, `find_stock_token`, the site and the Telegram bot:
  - **Words of intent are dropped** ("buy", "price", "check", "token", "stock", "shares", "of", "the", "how much", "is", "real", and the Russian for buy, price, share and token, …) when the query as typed finds nothing; `query_cleaned` says what was searched. A query of such words alone is answered as typed, so "of" never becomes a ticker, and a ticker that is such a word (`REAL`) is still found alone.
  - **Brands that are not the legal name** (SpaceX, Starlink, Google, YouTube, Facebook, Instagram, TSMC, Square, Cash App, …), from our own fixed table, matched with spaces and case aside. A brand finds only the issuer's own record by its ticker, as `match_quality: "brand"` and `match: "fuzzy"`, never `exact`: `simulate_buy` never quotes from a brand.
  - **"Did you mean"**: with nothing found, `did_you_mean` names up to 3 issuer-listed tokens nearest by spelling ("spacx" → SPCXc, SPCX). The site shows them as buttons, the bot as tickers to send.
  - A company name written with spaces or without them matches its name ("home depot", "coca cola").
- **The site installs as an app** (owner, 07.12: a product for ordinary people, read-only). A web app manifest with icons from the mark (192, 512, a maskable 512, a 1024 with no transparency for app lists, and an opaque home-screen icon), linked from every page. A service worker keeps only the site's own files and a "no network" page: it never stores a page or an answer, so `/api/*`, `/verify` and `/mcp` keep their own cache-control. The CSP adds `manifest-src 'self'` and `worker-src 'self'`. A test now pins that no page or script the site serves reaches for a wallet (`window.ethereum`, `eth_requestAccounts`, WalletConnect and the like).
- **A light theme, and docs that read comfortably** (owner, 07.12). The site follows the device's light or dark setting; dark is unchanged. In light, body, dim and faint text keep at least 4.5:1 on every surface, and the terminal stays a dark window on the light page. The browser's own bar takes the page colour in each theme. The docs column is wider, with the menu and the contents kept: prose is 18px sans-serif with a 1.65 line on a desktop and 16.5px on a phone, and a line stops near 78 characters, while tables and code take the full column and scroll in their own box.
- **Front page order** (owner, 08.12): the hero with the positioning line, "How it works", the terminal with its ticker, then "What a real dry run means". The terminal stays on the front page. Since it is no longer the first thing under the hero, whatever runs a command from elsewhere on the page (the hero's "try" chips, the ticker, the board) first scrolls the terminal into view and puts the focus on its window, then runs: smoothly, at once under `prefers-reduced-motion`, and at once when the page was opened by a link to a passport, which now starts at the terminal. The focus goes to the window, not the prompt, so a phone does not open its keyboard over the answer.
- The front page no longer names or links the Bankr skill: its catalog submission is closed (owner, 08.12). The README says the same; the skill stays in `packages/bankr-skill/`.
- **Money rewards for security reports are paused** (owner, 08.12): from 8 December 2026, while the product changes fast. Reports are still welcome, answered, and credited publicly with the reporter's consent; reports received before the pause are paid under the table in force when they arrived. `SECURITY.md`, the threat model, "Check us" and the landing FAQ say the same.
- **Every MCP tool name starts with what it does** (owner, 08.12, after an MCP directory's review of the tool set). Six were renamed: `stock_passport` → `get_stock_passport`, `recent_impostors` → `list_recent_impostors`, `recent_signals` → `list_recent_signals`, `largest_gaps` → `list_largest_gaps`, `data_freshness` → `get_data_freshness`, `address_on_date` → `get_address_on_date`. `tools/list` shows only the new names. **The old names keep working**: `tools/call` runs the new tool with the same arguments, schema, rate cost and answer, adding `_meta["com.proofofstock/deprecation"]` with the new name and the earliest day a removal may be considered (the stdio server likewise for `stock_passport`). **An old name is never removed on a date alone** (owner, 08.12): the server counts calls with valid arguments per old name and UTC day, name and day only, shown on the owner's dashboard (/stats) with the rule, and a name may go only when both hold: at least 60 days since the rename and 30 whole days in a row with no call by it. A removal will be a release of its own. The list is in [the tools reference](docs/reference/tools.md#old-names).
- **The neighbouring tools say which to take, in their first sentence**: `simulate_buy` is the quote and the dry run with no policy and no decision, `check_before_buy` the decision, which runs `simulate_buy` and reads the passport inside; `list_recent_signals` is every kind of change, `list_recent_impostors` the look-alikes alone. `simulate_buy` says what its dry run is: the exact swap run by `eth_call` and `eth_simulateV1` at one pinned block against the live token contract, never signed or sent. `list_recent_signals` now says its order as its answer gives it, newest last.
- An Aerodrome sell-back is held to the issuer's policy for the router of the deployment its own quote chose, not for
  every Aerodrome router.
- No definite verdict without `coverage_verdict: "definite"`: a not-listed answer with the field missing or unknown is CANNOT TELL; `find_stock_token` with near matches but no verdict leads CANNOT TELL; `verify_stock_tokens` says CANNOT TELL for a look-alike under no verdict and gives the start-of-address sentence only on a definite one. `/api/find` gives a near-match answer its `coverage_note` and `coverage_verdict` (it reads "not an exact match", never "listed").
- **Audit of #546, its notes closed** (outside review, 15.12).
  - Signals: a pause that changes across snapshots that could not read it is now said, as `pause_changed` with
    `from: null` and `data.last_read` (the last reading and its time); the same flags on both sides, or no reading
    ever, claim nothing. The last reading is kept across rows before the window too.
  - The denylist check has one mode again: `denylistProblems` drops the `parsed` option, which nothing read back, and
    requires a decisions link (absent, empty or not a link is a problem).
  - `live-field-sweep`: a 200 whose body is not a JSON object is a failure, never a silent skip. It now sweeps an Ondo
    token on Robinhood Chain and a Dinari token on Base without flags: read from a find answer's `co_issuer_matches`
    (it looked in `matches`, which hold the primary issuer only, so it swept neither), searched for on that chain
    when the first queries reach none; `--ondo` and `--dinari` still pick one.
  - Tests and locks: the MCP next-step guard has a control proving its bomb fires; look-alike fixtures carry the
    asked chain, as the search writes them; the sweep's HTML 502 case and every group that answered are checked.
- **Who bought the fakes: hidden below 3** (owner, 18.12). A chain with 1 or 2 bought look-alikes no longer publishes
  its totals: `/api/impostors` gives that chain `bought: { "fewer_than": 3, "note", "as_of" }`, and `/impostors` says
  "fewer than 3" for it. A sum over one or two look-alikes would be their own figures. A chain where none was bought
  keeps its zeros. The report's sum over all chains stays, except when the chains hidden this way come to 1 or 2
  together: the sum less the other chains would then be their figure again, so the page points to each chain's tab.
- **The docs home's "will never" card speaks of the Buy skill** (owner, 08.12). "Trade for you" and "Ask for keys or a
  wallet" gave way to "Hold your keys or your funds" (our servers never trade for you or touch your money; the Buy skill
  runs on your machine) and "Buy what you didn't ask for" (only the stock you name; in limit mode, up to the limit you
  sign, revocable).
  The README and the legal page now say the site and its tools only read, and the Buy skill runs locally.
- **One table of chains and what each can do** (`evm/core/stocks/chains.mjs`, 22.12). The MCP and OpenAPI chain enums,
  the wallet scan, receipts, the agent exam, the digests, the canaries and the ops scripts used to keep their own list
  of chains; each now asks the table for the chains with the capability it needs (verify, passport, impostors, peg,
  simulate, check_before_buy, signed, wallet_scan, tokenlist). Answers on Base and Robinhood Chain are unchanged.
  - Every address that `/verify` compares goes through one canonical form per chain (`evm/core/stocks/address.mjs`):
    lowercase hex on an EVM chain, exactly as before.
  - The copies that cannot import the table (the site's browser scripts, the guard and Bankr packages, the JSON
    schemas, the signed formats' chain ids) are held equal to it by a test.
- **The public changelog is current after every deploy, not only after the weekly release** (owner, 20.12). Each
  export to the public repository merges every waiting `changelog.d/` entry into `CHANGELOG.md`'s `[Unreleased]`, by
  the release's own section order and rules (`node scripts/release.mjs --fold-unreleased`), and leaves the fragment
  files out of the public tree so no entry appears twice; `changelog.d/README.md` stays. The weekly release is
  unchanged: it cuts the version from the same fragments, and its section is exactly what `[Unreleased]` showed. A
  fragment the release cannot read now refuses the export as well, naming the file. Folding twice adds nothing:
  an entry `[Unreleased]` already holds word for word is not added again, by the fold or by the release (outside
  review, 20.12).
  Locks: `tests/locks/changelog-fold.mutations.json`, `tests/locks/export-changelog-fold.mutations.json`.
- **A PR writes its changelog entry as its own file, `changelog.d/<slug>.md`** (owner, 09.12). When every PR wrote into
  `[Unreleased]`, almost every PR conflicted with the one merged before it. The Monday release
  (`node scripts/release.mjs`) now collects `[Unreleased]` and every fragment into the version's section, by section and
  then by file name, and deletes the fragments in the same commit; a fragment the release could not read fails its own
  PR. `stale:release` counts the fragments too. The convention is in `changelog.d/README.md` and
  `deployment/RELEASING.md`.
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
- **The MCP server's first sentence no longer promises a dry run without a wallet** (audit of the opener, 15.12):
  `check_before_buy` has the issuer-list check and the quote inside, and a dry run when a public wallet is passed. It
  also says a ticker is taken.
- **`check_before_buy` leads `tools/list`** (owner, 15.12), before the authenticity checks; its description opens with
  the one-call form (chain, ticker or address, dollar amount) and is shorter.
- **`/api/signals?symbols=` searches the issuer lists after the rate limit is charged**, and a refused symbol says to
  call the route again, not an MCP tool.
- **`server.json` and `/.well-known/mcp.json` name `check_before_buy`** (owner, 15.12): the registry description says
  it, and `mcp.json` adds `start_with` and `prompts`. The files in the repository only; nothing is published to a
  registry by this change.
- **nginx gives the site's upstream headers 8 KB.** The 30-day key's offer rides in the 402's headers.
- **The code reader reads proxy slots only when something changed** (node budget, 14.12: reading every proxy slot of
  every listed token every refresh made it most of the host node's bill). Each refresh now asks the logs, from the
  block after the last reading, for the proxy upgrade events (EIP-1967's `Upgraded`, `BeaconUpgraded` and
  `AdminChanged`) of every listed token that can delegate and of every beacon those tokens use; only a token with an
  event, a token whose beacon has one, and a token with no fingerprint yet is read again. Every other fingerprint is
  carried to the new block. Every slot is still read at least every six hours, which catches a contract that changes a
  slot without the event; a gap since the last reading too wide for the logs is read whole too.
  - **Only the proxies that emit these events are carried.** An EIP-1967 proxy (`eip1967`, `eip1967_beacon`) is
    carried while no event is seen; an EIP-1822 proxy (its setter emits `CodeUpdated`), a pre-1967 OpenZeppelin proxy
    and an `unknown` one are read again every refresh, counted in `/api/status` (`code_reader.read_every_cycle`).
  - **A carried fingerprint says so.** `code_fingerprint` gains `basis` (`read`, or `no_upgrade_event` when carried),
    `slots_read_block` and `slots_read_at` (when its slots were really read). A fingerprint whose slots were read more
    than six and a half hours ago is not served, and `valid_until` never runs past that.
  - **No false freshness.** A logs read that fails, is refused, or comes from a node that does not show, in the same
    batch, a head at or past the window's end and the window's last block carries nothing: that refresh reads every
    slot instead, and if that fails too the reading ages out as before and answers say
    `code_fingerprint_status: "unavailable"`. A refusal of a window as too wide halves it.
  - **A free node's reading is confirmed.** Slots and code a free node answers are read again at the same block from a
    second node of another operator, and kept only when both agree, code entries included; a disagreement asks the next
    free node, then the host's node, whose answer is kept. With no agreed answer nothing is kept. A free node's events
    answer is confirmed by a second free node over the same window; on a chain with one free node it is taken alone,
    counted. Each events window starts 64 blocks below the last reading, for a reorg. `/api/status` says how many free
    nodes a chain has and whether a host's node is set (`free_nodes`, `host_node`): with one free node and none, no
    reading is confirmed and none is kept.
  - **Free nodes first.** A refresh asks the free nodes first (on Base the same keyless nodes as the Dinari list
    reader, on Robinhood Chain its public node; `STP_CODE_RPC_FREE_<CHAIN>` replaces them, `off` for none) and the
    host's own node (`STP_RPC_<CHAIN>`, any node that is not a free one) only when every free one failed. Only a refresh that reaches the host's node
    takes one of `simulate_buy`'s node answers (`STP_NODE_ANSWERS_PER_MIN`).
  - **Counted.** `/api/status` gives each chain's `code_reader`: its last reading and today's calls, to the host's node
    by method apart from the free nodes'. stp-health alerts (`code-reader-budget:<chain>`) when a chain's calls to the
    host's node in one UTC day pass its budget.
  - [Re-check before you sign](docs/how-to/re-check-before-signing.md) and the passport reference say what
    `checked_block` now means: the last block the reading is known to hold at.
- A not-listed answer now carries `coverage_verdict` (`none` or `definite`) beside `coverage_note`, and `list_stale: true` when the issuer list could not be read again and the answer is from its last good copy. The MCP tools decide CANNOT TELL from that field, not from the note's words: a no-verdict passport, search or batch check leads with CANNOT TELL, and a listed or look-alike answer from a last good copy says so.
- **`deepest_pool_only` names how much of the amount goes through the unchecked pools** (outside review of #545,
  15.12). The KyberSwap route now carries `split_shares` (each split's pools and its share of the amount in), and the
  pool rule's evidence carries `unchecked_share` (0 to 1, or null when the route gives no shares); the sentence says
  "carrying N% of the amount" or that the share is not known. Data only: no rule reads it, and the verdict is the same.
- **Hardening from today's outside reviews, the deferred should-fixes** (outside review, 15.12).
  - `/mcp` past the free minute: a payment header that is not a payment's form (base64 of one JSON object, within
    8 KiB) is answered 402 before the body is read; a tool call refused for its arguments or an unknown tool is answered
    with its error before any payment is settled; the body is parsed once and handed down.
  - The registry archive names, in a row's `pause_unread`, outside the hashed body, the addresses whose pause the list
    published in a form that could not be read (stored as `[]` in the body); the signals never read those as "not
    paused". The passport reads the live pause by the one rule `pausedOf`, never a reading's stored `[]` over it.
  - Ticker arguments: with no definite verdict, a listed exact row beside a held one is ambiguous, never a pick; a
    bare ticker that only a co-issuer lists under its own suffix is refused with that token as a candidate.
  - Next steps and fix lines: every decorator is guarded the same way, the MCP one included; a dropped one is counted
    and logged by its name and error class, never its message. A passport asked for by ticker names the contract the
    ticker resolved to.
  - `denylistProblems(d, { parsed: true })` checks a denylist file read back by its shape.
  - `scripts/stocks/live-field-sweep.mjs` exits 1 when a request failed and 2 on a refused `--base`; its entry point
    is tested.
  - Tests and locks: the rules allowed to rest on nothing to read are pinned per chain; the stale-head bound, when a
    quote-only basis is produced, the buyer form of the transfer rule on Base and the garbled Date on the price list
    are locked; locks whose code moved are re-aimed.
- The lock jobs run in thirteen shards instead of twelve, to make room for the canary's new mutations.
- **/demo shows five of the tokens found, not all of them** (owner, 17.12). On a phone, a search that finds eighteen
  look-alikes filled a whole screen with one fake. The list now shows at most five rows: the original first, then up to
  three fakes (distinct symbols before repeats of one), then one token the issuer doesn't list. A button under them
  counts the rest by kind ("+13 more: 11 fake, 2 unlisted") and shows the whole list in place. It is a real button,
  collapsed by default, with `aria-expanded` and `aria-controls`. The card's own count stays the whole list's. This is
  display only: the agent, the guard's check and the simulated buy see every token as before.
- **`/denylist.json` is `pos-denylist/2`: partial, and it says so** (audit of the 14-day window; owner, 17.12: the free
  file and the search stay at 14 days). `complete` is always `false`, and `window_days`, `window_from`, `partial` (the
  file names only the last 14 days, an address missing from it is NOT cleared, ask `/api/verify` or `check_before_buy`)
  and each chain's `listed` and `left_out` are required; a file without them is withheld. There is no build of the file
  without a window. `/api/find` says in every answer (`impostors_searched`) that its look-alike matches are the window's
  and that no match is not clearance.
- `/api/impostors` lists the window strongest kind first again, then newest, so a burst of weak flags never pushes a
  symbol copy out of the first 50.
- A request with `X-POS-Key` to `/api/history/cases` is answered `private, no-store` inside the free window too, and a
  free answer says `Vary: X-POS-Key`. A key's request that reaches before its 30 days says `beyond_window: true`.
- A look-alike's passport page stays indexed at any age, like its `/impostors?token=` page: the fact and the verdict are
  public; no sitemap names an old one.
- The public list carries only allowed fields (an allowlist, not a list of hidden ones): a field the collector adds
  later is never published by default. A broken clock or a first-seen time days ahead never widens the window.
- `/impostors` says when the list's time cannot be read, instead of showing the page's own date as the list's.
- The 30-day key's text says what a partner key opens today (`/denylist.json` and the case events, 30 days) and what is
  planned. The `/api/impostors` example no longer shows a chain with one bought look-alike.
- **Dependencies** (ported from the public repo's dependency updates): `@noble/hashes` 2.4.0 → 2.5.0 (faster hashing, no
  API change for `keccak_256`; `@noble/curves` 2.4.0 keeps its own pinned 2.4.0), `marked` 18.3.0 → 18.4.0 (parser
  fixes only), and `actions/setup-node` v7.1.0 → v7.2.0 by commit sha in every workflow and in the exported public CI.
- **The weekly Impostor Report digest uses the owner's frame: authorized by the issuer** (owner, 17.12). The token
  pages use the same word, meaning on the issuer's own published list.
  - The count line now ends "none authorized".
  - The call to action is now "Buy what its issuer authorized" instead of "Check the contract, not the name".
  - The picture's first tile reads "Look-alikes, none authorized".
  - The post still fits an X post in a long week.
  - The card's lead reads "not authorized by their issuers", and its footer "Buy what its issuer authorized."
- **The digest is drafted in English only** (owner, 18.12: no Russian on POS). It no longer reads a words file
  beside the drafts and writes no `post-ru.md`. The script keeps no code for a second language.
- **Dinari's list on Base is kept fresh by a cheap change check, and read in full only when it changes** (owner,
  10.12). Dinari's list is its factory on chain, and a full read costs many node calls. The public nodes rate-limited
  those reads when they ran every 15 minutes, so the list is no longer read in full every 15 minutes.
  - Every 15 minutes a change check reads only the lengths of the factory's two arrays (dShares and wrapped dShares)
    at one finalized block, through one node. If both equal the list's, the list stays in use. That check is recorded
    as "length-checked at" a time and a block, apart from the full read time.
  - A full read (one node reads, a node of another operator confirms, as before) runs only when a length changed,
    when there is no list, or once the last full read is 23 hours old, an hour before it stops being fresh. A failed read or check is tried again after
    15 minutes, never in a loop.
  - The list counts as fresh while its last full read is at most 24 hours old, its last good change check is at most
    an hour old, and no change has been seen since the full read. A changed length takes it out of use until the full
    read succeeds. Checks that fail for over an hour take it out of use too, as a failed read did before ("cannot
    tell", `registry_unavailable`). A change check renews a confirmed list. It never makes a list by itself.
  - So a dShare Dinari adds is noticed within about 15 minutes of its block being finalized, then read. A check from a node whose finalized block is behind the last read or check, or more than 45 minutes old, renews nothing: the next node is asked.
  - The copy kept on disk (`STP_CO_ISSUERS_DIR`) carries the same fields and obeys the same rule. A restart is not a
    full read: the kept list is checked when its next check is due.
  - `/api/status` `co_lists` adds `length_checked_at`, `length_checked_block`, `length_checked_age_s` and
    `length_changed` for Dinari's list (null for Ondo's). /status judges Dinari's row by its last check and names it.
  - More free nodes, the paid one last: a read and its confirmation now come from free Base nodes of different
    operators (publicnode, Pocket Network, 1RPC, Blast, then base.org, each paced). The host's keyed node
    (`STP_DINARI_RPC_BASE`) is tried only after every free one, as a reserve. It still never confirms, and two nodes of
    one operator still never confirm each other. Tenderly's gateway stays out.
  - Ondo, Coinbase and Robinhood are read as before.
- **The hourly look-alike collector no longer reads any co-issuer list itself.** Its case archive now uses the copy the
  site keeps, while it is fresh by the rule above, as the buyers have done since 10.12. So the site is the only reader
  of Dinari's factory, and the cases and the site's answers use the same lists.
  - With no fresh copy, the behaviour is as before: no case opens or changes kind on that chain, closes still go in,
    and the run raises an ALARM and fails the unit. The ALARM now reads "co-issuer list not fresh".
  Deploy note: after this deploys, root adds `STP_DINARI_RPC_BASE` to `/etc/pos/rpc.env`, set to the host's paid Base
  node, without printing the value or the file, and then restarts `stp-web`. It is only the last reserve: until it is
  set, the free nodes alone carry the change checks and the full reads.
- **The docs name our Glama connector page again** (owner, 22.12), one line under the MCP registry line in the quick
  start of `/docs/`, so a list that asks for a link to it from our own site can find one. The footer stays as it was.
- **/stats counts external payers, and shows our own as first-party, labelled** (owner, 17.12: real usage, no wash
  trading). The paying-wallets tile is now "External payers": payments from our own wallets were already left out of
  it and are still never added to it. What changed is that they are no longer only a count of transfers left out:
  they are listed under the external payers as first-party, each with its label. The labelled wallets live in
  `FIRST_PARTY_PAYERS` (`apps/base-rpc.mjs`): the test wallet, the Bazaar autopay and the Checked Buyer demo agent.
  Others of ours still go in `STP_STATS_OWN_WALLETS`, shown as "ours". `OUR_PAYERS` now holds all three. Its only
  consumer is /stats, and this tile is the only payer count there: the payment state for stp-health counts no sales and
  names no payer (since 12.12), which a test now pins. Our own transfers under the price are said apart in the note. Locks: `product-weeks` (first-party never into the external
  tile or list, nor externals into first-party, nor own dust), `first-party-payers` (the three wallets, lowercase) and
  `first-party-wiring` (the server passes the wallets, labels and payments).
- **A tidier footer** (owner, 12.12). The token list, the look-alike list and the badge are no longer a row of mono chips
  under the logo on the landing only: they are plain links in the Developers column on every page (the two feeds after
  API reference, the badge after Connect your agent). The exam is a plain row after Status, with the same live dot and its
  count small and muted after the name, no pill. The disclaimer under the columns is plain text: the methodology it named
  is "How we check" in Trust. All four columns share one left edge and one row rhythm, on a wide screen and a phone.
- **The counter tiles drop their window** (owner, 14.12). Under the numbers in the hero the labels read "checks" and
  "AI, bots", without "30 d" or the days counted; each tile's title, its screen-reader line and the How we count page
  still say the window the number covers.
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
- **The header: four tabs and one button** (owner, 09.12). Every page now carries the logo (home), Now, Impostors, Demo
  Agent and Docs, and one primary button on the right, "Connect your agent", which opens the one-click MCP install on
  the home page (Claude, Cursor, VS Code, LM Studio). The page you are on is marked as before. The Home tab is gone: the
  logo does that.
  - Methodology, Proofs and the API reference are reached from Docs: "How we check", "Proofs" and "API reference" in
    its sidebar and as three cards on its home page.
  - Status and History moved to the footer; the Impostor Report also links History beside its case archive. No page
    or address was removed: every old link still opens the same page.
  - On a phone the bar no longer wraps into rows of chips: the logo and the button share the first row, the four tabs
    the second, and the button stays visible. The docs sidebar starts below the bar at every width.
- **One footer on every page** (owner, 09.12). Four columns: Product (Now, Impostors, Demo Agent, Check a token),
  Developers (Docs, API reference, MCP tools, llms.txt, Connect your agent, Agent test), Trust (How we check, Proofs,
  Status, History, Security) and
  Company (Legal, Contact, X, Telegram), and one line at the bottom, "© Proof of Stock · Built on Base". Four columns on
  a desktop, two on a tablet, one on a phone. The home page keeps its token and look-alike lists, its badge, its note and its
  icons around the same columns. Contact writes to hello@proofofstock.com, the one public address: the footer had no
  email since 11.11, and the owner asked for this one.
  The home page's icon row gains an Email button beside X, Telegram, the bot and GitHub, to the same address.
- **History named as its own paid product** (owner, 17.12). The series' 402, `/openapi.json` and the catalogue
  description say what the pass price buys there: a number of token-days of one token's premium and depth, by day or by
  hour. The series' openapi description states the order of #585: a bare request without a payment gets the offer
  first, and a payer or pass holder with bad input gets 400, with nothing taken.
- **The impostor case archive: the last 30 days free, older with a pass** (owner, 09.12). `/api/history/cases` answers `since` back to 30 days without a pass (before, every list was cut to 7 days whatever was asked); events older than that, and the new `until` (walk the archive back 50 events at a time), are served only under a live x402 pass, the same pass that buys the series. Without a pass such a request answers the 402 offer, never a shorter answer; where passes are off, a 404 that says so. Free answers carry `free_window_days`, `free_from` and `older: "pass"`; paid ones `pass: true` and are never cached. The default answer, one address's whole case (`/verify`, the passport), the case pages, `/history`, `/api/history`, every registry snapshot (`/api/history/registry`, any date), `/api/impostors` and `/api/denylist` are unchanged and free. `docs/legal.md`: bulk redistribution, or building a competing list from the data, needs our written permission. Mutation locks: `tests/locks/history-older-pass`, `history-older-floor`.
- **The home page, shorter, with the live answer beside the headline** (owner, 23.12: hero variant C, "live evidence").
  Under the headline one line says what it does: verify the token, price your size and dry-run the swap before
  anything is signed; the two buttons connect your agent or check a token in Telegram. Beside it a small card shows
  the live $100 of NVDAc on Base the page already holds: the issuer list with the start of its hash, what you get,
  your fill against the issuer's price, the sell-back, how far the size fits and the block it was read at. It asks
  nobody for it, gives no wallet and says so; with no answer held it keeps a short line with no figure. An open page
  renews it with the $100 block; past the age at which the server would drop the answer, it is no longer called live
  and dims.
  - The page now reads: the live $100 example with the comparison, the terminal, connecting an agent (one tab each for
    Claude, ChatGPT, Cursor and code, CSS only), this week's look-alikes, trust in one line with three questions (is it
    safe to buy what you verify, is it safe to connect my agent, is it paid), and a footer row of fourteen links
    (Guides, Proofs, Integrators and Pricing among them; security.txt is linked from /security).
  - Moved off the page: how it works and the dry run's own words to docs/explanation/how-it-works.md ("The dry run");
    what we check, step by step, to the methodology ("What we check, in short"); the five other questions to the
    methodology ("Questions the home page used to answer"); where the gaps open to /now, linked from one line under
    the terminal. Old links to /#how, /#checks and /#pay still land.
  - The animated "How it works" drawing, back on the page since 16.12, leaves it again with this change, and `flow.js`
    with it; its words stay on docs/explanation/how-it-works.md. (The two entries of 16 and 17.12 that brought it back
    and tested its dots are dropped from this release's notes, since the drawing is not on the page they describe.)
- **The home page's top, wider and evener** (owner, 23.12: the headline was squeezed into four short lines, the counts
  sat in a cramped box, and the card named Base alone). The hero now takes the site's wide column, so on a wide screen
  the headline reads in two or three lines; the shield is smaller and the card a little narrower, with nothing taken
  out of it.
  - The line above the headline names Robinhood Chain beside Base wherever the page shows that chain (it follows the
    page's Robinhood switch, off for now); on a phone it breaks before the chains, never after a dot.
  - Under the card's checklist one line says Robinhood's list on Robinhood Chain is read too, with that list's token
    count, taken from the list the server already holds; with no fresh copy of that list, or while the page hides
    Robinhood Chain, the line is left out. There is no second live example on Robinhood Chain.
  - A second line under a value in the card (the list's hash, the fill against the issuer's price, the sell-back's
    loss) no longer starts with a dot you can see; a screen reader and copied text keep it.
  - The four counts under the hero stand in four equal columns across its width, each number and its label on one
    centre line, a thin line between two, and every label one or two words on one line, in 13 px: checks, AI & bots, issuer
    tokens, look-alikes. What each counts, over which days, which lists and which chains stays in its tooltip, in the
    line a screen reader hears and on /status. One green dot beside "How we count", on its own centred line, says every
    number was read within its freshness limit; with any count not read, there is no dot. On a phone, two by two.
  - The section under the hero no longer repeats the card's figures: the big "You pay / You get / Sell straight back"
    row is gone, since the card shows the same answer. The section keeps the question with its time, the comparison
    with a typical token scanner and the proof, and is now headed "What the card above checks, and what a scanner
    misses". The card's "The whole answer" link still lands on it. The side-by-side picture at /compare-card loses the
    row too.
- **The home page's counts, bigger and with a short roll** (owner, 24.12: the strip under the hero looked lost, small
  numbers spread across a wide row, and the roll showed a fraction of each number for seconds). The four numbers are
  now about 40 px on a wide screen, about 32 px on a tablet and 26 px on a phone, their labels 14 px, and the four
  stand in a band of at most 940 px centred under the hero. Labels stay on one line wherever the four sit in a row; on
  a phone the counts stay two by two.
  - The roll now starts near each number and lands on it within about two thirds of a second, so a quick look or a
    screenshot never shows a figure far below the real one. Under reduced motion, without script, and when the counts
    are below the screen as the page loads, the numbers the server wrote stand as they are and never roll.
  - The wording, the figures, the tooltips, the line a screen reader hears and /status are unchanged.
- **Who bought a look-alike: two counts, the dollars for the second only** (look-alike measurement, 11.12). The counter
  counted every wallet a pool paid out to, so round trips (the same wallet buying and selling within the hour), bots and
  the creator's own wallets made the "bought this fake for $X" figure read like victims and losses. Now each look-alike
  says how many wallets bought it and, of them, how many are likely real buyers: no buy and sale of it within an hour,
  no buy and sale in one block or more than 50 trades of it, not the creator's (the sender of its creation transaction or else of its first mint,
  the dataset's deployer, and wallets they sent it to). Only the likely real buyers' dollars are shown on /impostors,
  its case pictures and /stats; "Most bought" ranks by them. /api/impostors and the published file keep `buyers`,
  `buys` and `usd_spent` as they were and add `likely_real_buyers`, `likely_real_buys`, `likely_real_usd`, `left_out`
  and `rereading`. A state from before is read again from each look-alike's first block for the new count: the first
  count and the private ledger are not counted or written twice, and the new fields are null until it is done.
- **v2 pools are read** (11.12). Buys through Uniswap v2 pairs and Aerodrome's volatile and stable pools on Base, and
  Uniswap v2 pairs on Robinhood Chain, count like any other pool's; the pool sweep reads their creation events too.
- **The deployer is the chain's creator** (11.12). The buyers step reads the sender of each look-alike's creation
  transaction once and keeps it privately; the impostor list takes it as the deployer, so `same_deployer_impostors`
  counts look-alikes found by the symbol and pool sweeps too. The address is never published.
- **The pool sweep runs on Base** (11.12) whenever the host's own node is set (`POS_POOL_SWEEP_BASE=0` turns it off),
  starting a week back: a look-alike that gets a pool on Base is read by the next hourly run, as on Robinhood Chain.
- **The buyers of a look-alike are kept, privately** (owner, 09.12). The collector writes one line per purchase it
  reads to a ledger beside its state, `/var/lib/stp-impostor-buyers/<chain>/impostor-buyers.ledger.jsonl`, 0600: the
  chain, the look-alike, the block and its time, the transaction, the buyer's and the sender's address, what was paid
  and its dollars, and whether the deployer bought it. Written before the window's counts are committed (a failed
  write commits nothing). A window read again writes none of its lines twice (keyed by chain, transaction and
  look-alike past the size committed with the last window); nothing is ever cut from the file, and health-check tells
  when it passes 1 GiB. Every unit but the collector and the backup is run so that the directory does not exist for
  it; the backup copies it, encrypted. No address is published in any file, page, picture, API answer or log line.
  `docs/legal.md` says so, with no set end date.
- **One name and one sentence for the 30-day key** (outside review of the pass-plan change). Every text that names it
  now says the same: a partner key sent in the `X-POS-Key` header, valid for 30 days and reaching back 30 days,
  planned at 50 USDC as one x402 payment with no renewal; the 0.01 USDC per-call pass does not open older records;
  until it is on sale, a letter to hello@proofofstock.com, and a partner key already held works the same. The
  OpenAPI description of `/api/history/cases` loses a broken sentence and gains these terms.
- **No text sells who bought a look-alike with the key.** How many bought a look-alike and its same-deployer count are
  in no list, with or without a key; a key holder's `/api/impostors` and `/denylist.json` items drop the hidden fields
  too. The `?token=` notice and the reference say so.
- **Every sentence that stops a list names the batch call with its parameter**:
  `/api/verify?chain=<chain>&addresses=<a,b,...>`, up to 50 at once, free.
- **The free batch is served and checked** in the tests: 50 addresses answer free with payments on, 51 without a payment get the 402,
  and a pass really bought still gets the 403 for older case events. The MCP tool list and the OpenAPI document go
  through the no-recurring-plan sweep. New locks: batch-pointer-denylist, batch-pointer-find, older-pass-note-key,
  impostors-key-box-style; impostors-key-page now fails on a test of the box itself.
- **A 30-day key, never a recurring plan** (owner, 17.12). Every public text that offered older look-alikes now names a
  30-day key: planned at 50 USDC as one x402 payment with no renewal, and until it is on sale, a letter to
  hello@proofofstock.com. No recurring billing, renewal or key reissue exists or is planned. Fields renamed with it:
  `/api/history/cases` says `older: "30_day_key"`, a key's answer carries `keyed`, `key_window_days` and `key_from`
  (were `subscriber`, `subscriber_window_days`, `subscriber_from`), and its `403` names the key in `with_key` (was
  `subscription`). On `/impostors` the box is `#key`.
- **The free batch check is named wherever a list stops.** `/denylist.json`'s `partial` note, every `/api/find` answer
  and the `/impostors` key box say that `/api/verify?chain=<chain>&addresses=<a,b,...>` checks up to 50 addresses at
  once, free, at any age, with the verdict per address and nothing else.
- **The public impostor list covers the last 14 days; older needs a 30-day key** (17.12, owner: publish counts,
  not whole lists). `/impostors`, `/api/impostors`, `/denylist.json`, the token page's look-alikes and `/api/find` list
  only look-alikes first seen in the last 14 days, through one filter (`apps/stocks-impostors-public.mjs`). The totals
  stay public and cover the whole list: look-alikes found, new this week, the wallets that bought them and what the
  likely real ones paid. No row, case, card or answer names a deployer, a same-deployer count or who bought a single
  look-alike; the "Bought by" and "Same deployer" columns, `?sort=money` and `?show=all` are gone. "Show all" leads to
  a 30-day key (planned: 50 USDC as one x402 payment, no renewal), contact hello@proofofstock.com until it is on
  sale. A partner key (`X-POS-Key`) is that key and reaches back 30
  days, never further: `/denylist.json` and `/api/history/cases` of that window (free window 30 → 14 days; an x402
  pass no longer opens older events, `403` without a key). Nothing older is served through the API to any key. A look-alike older than the window keeps its own page at any age with the bare verdict (not the issuer's token:
  name, symbol, chain, the stock it imitates, first seen), indexed, never in the table; one address is still answered at any age by `/verify`, `/api/verify` and the passport. The passport's
  `impostor_listing` drops `same_deployer_impostors`.
- **The report says how fresh it is.** "List rebuilt N ago", the time of the last purchase read, a notice when the list
  is more than 3 hours old or the purchase reader has not moved for 6, and a lower-bound note while the history of
  some look-alikes is still being read back. Nothing is deleted: only what is published shrank.
- **Terms, "Use of our data"**: reselling our answers, or serving them onward free, is allowed to anyone who keeps the
  three rules on `/integrators`; a partner key is recommended, not required. Bulk mirroring (copying the dataset or the
  history wholesale) stays forbidden. The Terms and `/privacy` also say what the new end-agent counts keep.
- **A key opens what a pass opens** (owner, 22.12). A 30-day key's session (signed by the wallet that paid for it), or
  a partner key the owner issued with `--opens-pass`, gets the batch check of 51 to 150 addresses and History
  (`/api/history/series`) with no pass and no payment, charged to the key's own minute, never the address's. History
  gives such a key the same 31 credits a pass buys, in every 10 minutes on the clock; past them a 429 with Retry-After
  (readable from a browser), never a 402. A partner key issued without the flag opens what it did before. The address's
  pass works as before. The key's 402 body, the `/impostors` key card, llms.txt, `/openapi.json` and the HTTP reference
  say so in one sentence built from the constants.
  - `scripts/stocks/partner-key.mjs issue --opens-pass` sets `opens_pass` on the key record; sold 30-day keys always
    have it; `list` marks it.
- **The 30-day key card says before payment who is paid and which wallets can use the key.** The payee and the smart-wallet limit sit beside Buy, no longer folded under Details.
- **The 30-day key card shows on request, not to everyone** (owner, 20.12). It is folded behind one line that names the price; the link /impostors#key30 (the phone QR's) and a payment already signed in the tab open it.
- **The payment module that offers the 30-day key is pinned.** `deployment/host-files.sha256` now names the module
  copy that sells the key, so `GET /api/key30` answers with its x402 offer instead of 404 once a release carries it.
- **A 30-day key works for one consumer only** (owner, 19.12). The key works only with a signature from the wallet that
  paid; one active session at a time. The key alone opens nothing on the data routes (401): `POST /api/key30/session`
  with the key returns a message to sign (EIP-191, a nonce of ours, five minutes); signed by the paying wallet it returns
  a session token for an hour, sent in `X-POS-Key` like any key. A new session ends the live one at once ("session
  replaced"); more than 6 replacements within an hour freeze the key and alert the owner once. The key's record keeps
  the paying wallet as a salted hash; tokens are kept as hashes in memory; a replacement is logged with a hashed client
  address and its network name. The Buy button on `/impostors` starts a session from the same wallet and renews it while the tab is open (the wallet asks to sign each time).
- Key sale follow-ups from its outside review: `X-POS-Claim` in either case, an empty one refused; the key's 402 carries
  its own x402 Bazaar extension; every keyless answer of the sale carries its code and action; `docs/legal.md` and
  `/privacy` say what the Buy button signs and what a 30-day key keeps.
- After the outside review of the binding: the paying wallet comes from the payment module's own record (recovered
  from the payment's signature, v1 or v2), never from a client header; challenges are not stored and are capped per
  key and client; only takeovers from another client count toward a freeze; the owner thaws a frozen key on the host
  (`partner-key.mjs thaw`); a new key in place of one not received needs the paying wallet's signature; the offer and
  the Buy page say a contract wallet cannot use the key. Claims are compared in lower case: none were stored before,
  the payment module having never been installed.
- After the second outside review: a replaced key keeps its id, what is noted on it and its count toward a freeze, and
  a frozen or revoked key is never replaced; a freeze that cannot be written is still alerted and held until written;
  a payer named in checksum case is the same wallet, and a settled payment whose payer cannot be read says how to get
  the key without paying again; a reissue's wait or freeze is said before any signature is spent; the offer states the
  wire format, and "already used" says whom a payment's answer goes to and how its owner gets it back.
- After the third outside review: the Buy page's session button reads the server's nonce as it is (it could not start
  a session before), tested against the real route; a client may name itself in the signed challenge, and the same
  client id is one consumer from any address; spent challenges are held five minutes and capped; the reference says a
  session token is a bearer token for its hour; "already used" says that without a claim the network address counts;
  the reconcile record names who may receive a payment's answer.
- Simplified the 30-day key order card and added a QR code that opens the card in a phone wallet's browser.
- 30-day key, before its install: a challenge is spent, and counted against its key's share, only by the paying wallet's
  signature, so someone holding the key alone cannot use up that share and lock the payer out; signatures that are not
  the payer's are capped per client (`429 signature_wait`). The key's 402 body carries `how_to_use`, the whole way of use
  (the session calls, the signed `client` id and its format); the offer's own description fits the Bazaar's 500
  characters. A stuck key payment is reconciled by hand (a known limit, in the API reference).
- 30-day key, before its install: the per-address cap on wrong signatures counts only signatures that are not the
  payer's, so the payer's own signature goes through from a shared address whose cap others filled. The key's how-to
  asks for one client id per consumer, kept across runs.
- 30-day key, before its install: the `/impostors` footer names the session and reissue signatures; a settled payment
  whose paying wallet cannot be read answers with `payment_unknown` (do not pay again); a key frozen again after a thaw
  is a new alert; a session's answer says whether it was a counted takeover and how many are left; spent challenges
  are capped per key as well as in all; the payment module's "already used" words differ for a pass, a 30-day key and
  a payment spent elsewhere, and the offer asks the buyer to keep its claim and resend it on every later ask.
- The 30-day keys the site sells are written to a directory of their own, `STP_KEY30_KEYS_DIR`, the one keys directory
  the site can write; the owner's partner keys stay read only to it. The site reads both, and a record in the sold-keys
  file is taken only if it is a sold key on a sold key's terms whose id and hash no owner's key has, so it can never
  add or override an owner's key. `partner-key.mjs` lists both, and revokes or thaws a sold key in its own directory.
- Sold 30-day keys, after outside review: a record in the sold-keys file is also checked against the clock (created by
  now, ending at most 31 days from now); a sold key's terms (600 units a minute, 3 webhooks) are pinned on their own,
  apart from the owner's defaults; and an id on no keys file is "unknown" only once both files are read. No key was sold
  before the sold-keys directory, so nothing moves from the owner's directory: the session route serves sold keys only
  from the new one.
- **A shorter home page, nothing lost** (owner, 16.12). The page now runs: the headline, the terminal, the $100 block,
  the look-alikes, agents, where the gaps open, questions. Every block that left moved somewhere, and every old link
  still lands:
  - **How it works** has a page of its own, [How it works](docs/explanation/how-it-works.md), in the docs index, the
    sitemap and `llms.txt`. A one-line link keeps the old place on the page, and `/#how` opens the page.
  - **What we check, step by step** folds under the $100 block, in one closed expander; `/#checks` lands on it.
  - **Paid passes (x402)** are one line in the agents' section, linking to [Pay per call](docs/how-to/pay-per-call.md),
    which now opens with the three steps. Where the page has no such line, `/#pay` opens that page.
  - **The seal's demo** is one line under the $100 block, with the sentence on why the chain is there and a link to
    check a seal yourself; `/#seal` lands on it.
  - **The look-alikes board** shows the three freshest cases and links to every one on Impostors.
- **The landing's "$100 of NVDAc on Base" block now moves, once, when it scrolls into view** (owner, 16.12). The hero
  runs left to right in about two seconds: $100, the arrow, the tokens counting up, the arrow, the dollars back counting
  up, then what you'd lose. The table's rows come in one after another, and our marks pop in after them. While the page
  is open and shown it asks for the block again now and then, less often each time nothing changed (`/live-example`, the
  same block, not indexed, a minute's public cache with an ETag, capped per address): when the answer's time changes,
  each figure that changed ticks to its new value, lit for a moment.
  - The figures are in the page as text from the first paint; the count is aria-hidden digits laid over them.
  - Transform and opacity only, no layout shift; nothing moves under reduced motion; no animation library.
  - The script (`motion.js`) is the site's first typed browser file: `// @ts-check`, checked by
    `tsc --checkJs --strict` in CI (typescript is a dev dependency only).
- **The $100 block says what a figure means only once the figure has stopped counting** (16.12). "That's X% above
  the real share price" and "You'd lose N¢" are the server's words for the answer's final figures. While a figure
  counts up, its line is now held unseen, and it fades in on the frame the count ends. The words are never written
  or worked out in the browser. Without motion (reduced motion, a program, a printed page) nothing counts, so both
  lines stand at once. A browser test samples every frame of the count, on first view and when a new answer ticks
  in: each line is unseen while its figure counts, and its words stay the answer's.
- **The home page's counts say what they count** (outside review of the live page, 23.12).
  - The agents card shows the programs that ran a check, labelled "AI, bots that checked". It used to show every
    program that called our API or MCP, most of them catalogs and scanners that only connected or listed the tools;
    that count is now in the card's title, beside the check count, and still leads /status.
  - "issuer tokens" says how many lists it sums ("issuer tokens, 4 lists"), and its title gives each list's own count.
  - "look-alikes now" is "open look-alikes", with the chains it counts, and its title gives each chain's own count.
  - The terminal's greeting names every issuer list with its count (Coinbase's and Dinari's on Base, Robinhood's and
    Ondo's on Robinhood Chain), says that a ticker search lists Coinbase's and Robinhood's tokens while a pasted address
    is checked against every list, and its status bar counts every list on a chain.
- **A quote is fit for its size only when the round trip costs at most 10%** (owner's review of the landing, 09.12).
  `fit_rule.min_sell_back_share` is now 0.9 (was 0.5): the best exit for the bought tokens must return at least 90%
  of the input. A line under it is unfit (`sell_back_low`): on Base the other source's line is the price when it
  passes, otherwise the answer is `no_fit_quote`, and `check_before_buy`'s `simulated_buy` denies it with the share
  and the floor in its evidence.
- **The sell-back is the best exit across the venues we ask** (owner, 09.12). A pool whose USDC side is thin quoted a
  fair buy and paid back far less on the way out, while the aggregator took the same tokens back near the price; the
  round trip was that one pool's thin side. Now a line's tokens are quoted for sale on Aerodrome and KyberSwap, and
  the one that returns the most is its sell-back: `sell_back.source` is the exit's venue, `tokens_of` the buy's, and
  `exits` every venue asked with its own return. The lead names both legs ("bought via Aerodrome, sell-back via
  KyberSwap") and says the other exit when the two are more than 2% of the input apart. Aerodrome's line asks the
  aggregator for its exit only when its own exit is under the line and its buy within the impact line, so the
  per-client share keeps a call for KyberSwap's build. A thin exit read is never replaced by one not read: the line stays unfit and the lead says the other venue was not read; a
  venue the issuer's B20 rules refuse is no exit. `check_before_buy` reads a sell-back from the other venue when it
  sells this quote's tokens (`tokens_of`) and names its venue in the evidence.
- **An exit not measured is said, never a plain fit** (core-truth audit, 10.12): each line carries `exit_measured`
  (additive). A line whose sell-back was not read is fit on its quote alone: it is the price only when no fit line's
  exit was measured, the lead says "Its fit rests on the quote alone", the landing card says so instead of "yes",
  and `check_before_buy` stays unknown on it. When the issuer's B20 rules refuse Aerodrome's exit, the same tokens'
  exit through KyberSwap is asked, and the lead says Aerodrome's is refused.
- **The landing's live example says what "fit" was held to:** "yes: the round trip costs at most 10%, and the buy is
  at most 5% over the pool's own price", or "no: sell_back_low (the round trip costs more than 10%)"; its Sell-back
  row names the exit's venue, and the other venue's return beside it when the two are far apart.
- **The counts card's agents tile reads "AI bots, N d"**: the count is every program that called our API or MCP (AI
  agents, catalogs and scanners, once per address and user agent, our own monitors left out), and its title says so.
  The apps that named themselves stay as small print. The API field and route are unchanged.
- **Card 02 shows NVDAc's current issuer price with its age**, written in by the server from the list it holds; with
  none held, the line names its token and gives no figure. A fixed sample price no longer stands beside the live one.
- **The landing names each chain's issuers:** Coinbase and Dinari on Base, Robinhood and Ondo on Robinhood Chain; the
  transfer rules (B20) are Coinbase's; the Buy card says Robinhood Chain gets no swap link yet. While the page shows
  Base alone, the look-alikes board says "on Base" in its title and where Robinhood Chain's cases are.
- **US spelling throughout the site and the docs** ("centralized", "color", "license", "catalog").
- **The landing breathes between its blocks** (owner, 16.12: they "ran on like a train, with no transitions"). One gap
  between top-level sections, wider on a wide screen than on a phone and larger than any gap inside a section. Each
  section opens the same way: a small numbered eyebrow, its heading and a one-line lead. A quiet line fading at both
  ends divides two sections. Each section below the screen fades and rises in once as it comes into view, by the same
  motion script as the $100 block: transform and opacity only, nothing under reduced motion, and the page is whole
  without script. A section is held unseen only just before it comes on screen and for 1.5 s at most, and never for a
  crawler, a headless browser or screenshot tool, a page opened at a link to a place on it, or a page being printed.
- **The footer is about half as tall.** On a wide screen the brand stands beside the four columns, and a long column runs
  in two. On a phone each column's links run on in a line under its head.
- **The landing's side-by-side now says what your trade will do, in three layers** (owner, 16.12, after the approved
  prototype v2). On top: you pay $100 → you get N NVDAc, how far above or below the real share price → you sell
  straight back for $Y, and what you'd lose (or gain), worked out from the dollars in and back; a Live pill and the time
  of the answer. Under it, seven plain questions as a real table: a typical token scanner's two ticks, a "sometimes" and four dashes beside our
  short answers, with "with a wallet" on the dry run. Behind "Show the proof", closed by default: the price ruler, the
  venues, the size meter, the sell-back, the dry run and the block and list hashes as chips that open and copy.
  - Every number comes from the live answer with its source and time; a field the answer lacks (no wallet, a venue not
    read, no sell-back, no reference price, no size probe) is said, never shown as a zero or a tick.
  - The list's hash is shown once, under the proof, and the gap against the limit is said once.
  - Marks are hidden from screen readers, whose words stand beside them; the proof and the chips open from the
    keyboard; the Live dot stops under reduced motion; nothing runs past a 390 px phone.
- **The 30-day agent line under "Ask it from your agent" moved into the card** (owner, 09.12): the page shows the
  agent count once, in the hero. The apps sentence beside it became the agents number's small print, over 30 days
  instead of 7.
- **A failed chain check says which node said what.** The log line of a check that is not confirmed names each node's
  answer as `operator: code` (our own codes and operator domains only, never a URL or a node's text), and
  `/api/status` `listing_hold.chain_check` counts failures by `failed_why` and by `node_errors`, so a rate limit can be
  told from a node that does not keep the transaction.
- A test now shows that a restart keeps a co-issuer's first-seen times (the hold's own file beside the kept lists): an
  address seen before the restart is not held again.
- **The MCP tools take the arguments an agent means** (owner, 22.12). A call by the names agents use is run rather than
  refused: `address`, `contract` or `ticker` for `token`, `network` for `chain`, `amount_usd` for `usd`, `q` or `name`
  for `query`, one address as a string for `addresses`. A chain is taken in any case (`Base`, `robinhood-chain`), `$TSLA`
  as `TSLA`, and `"100"` as `100`. What was taken is said in `_meta["com.proofofstock/arguments"]`, with the field to
  send next time. An alias next to the tool's own field, or two aliases for one field, is still refused: nothing is
  picked for the caller.
- **A missing chain is filled only when it is certain**, and only for a tool that decides nothing: one chain's issuer
  list has the token, and every other chain's list was read fresh and does not. A list that could not be read, a stale
  copy, a token in its listing hold or an ambiguous ticker on any chain fills nothing, and the refusal says why.
  `check_before_buy` and `simulate_buy` never take a chain the server picked: their refusal names the one chain to send
  (`error.data.chain_candidates`, and the example).
- **A refused call says what to send.** The error names the field and the rule (`error.data.field`, `error.data.rule`:
  missing, unknown_arg, wrong_type, wrong_form, not_one_of, out_of_range) and gives a working call
  (`error.data.example`, also in the message). An unknown tool name is answered with the closest real tool
  (`error.data.did_you_mean`) and its example, never with the name it was sent. The codes are unchanged: still
  `bad_arguments`.
- **`verify_stock_tokens` says why an address is not listed**: an address on the other chain's issuer list is named
  with the chain to ask, and `next` offers a new step, `verify_on_other_chain`: verify it there first. No buy step is
  offered on a chain the caller did not name. For the rest, the summary points to
  find_stock_token. The batch code is unchanged.
- The visit counter's MCP row also keeps, for a tool call, the refusal's rule and field, the nearest tool to an unknown
  name, the aliases taken, whether the chain was inferred, and how many addresses were on the other chain's list. These
  are names from our own lists, never a value the caller sent (docs/legal.md, "What we count").
- **The MCP server opens with the decision before a purchase** (15.12). Its first sentence, the one an agent that reads
  nothing else follows, now says to call `check_before_buy` right before buying (chain, contract address, dollar
  amount: one call, ALLOW, DENY or UNKNOWN), `find_stock_token` first when only a ticker or name is known, and
  `verify_stock_tokens` to check addresses held, quoted or listed. It used to name only the last two.
- **The stdio MCP server, after the outside review of its audit fixes** (outside review of #648, 18.12):
  - an answer without the site's time (no Date header) is refused by `get_data_freshness` and `find_stock_token`,
    never aged or dated on the local clock.
  - a 402 says plainly that the local server cannot pay the offer, and `structuredContent.pay_at` names where to pay
    it: the offer's own address on the site, else the site's pass route. An address off the site is never repeated.
  - `retry_after_s` only when the site gave a wait; a refused partner key, or one that did not cover a call, names
    `POS_KEY`.
  - `verify_anchor` passes over an index day with no manifest, and gives no hash for a day whose manifest cannot be read.
  - the tests also hold a matching search, `check_before_buy` and `simulate_buy` equal to the site's answer with the
    list locks on, and match batch rows in another letter case with hex letters.
- **The stdio MCP server, after the outside review of #658** (19.12):
  - a 402 says the site's payment buys a pass, not that call alone, and that `/api/pass` sells the same pass up
    front; an offer naming an address off the site is said to be not the site's, with nothing to pay from it.
  - `verify_anchor` keeps a day whose index names its manifest under another name, and refuses it by name with no
    hash, never "no anchor"; a day with no manifest yet is still passed over.
  - the local server's own refusals (no site time, a batch that does not match, an unreadable or misnamed manifest)
    now reach the agent in their own words instead of the generic "unavailable".
  - a 429 no longer guesses that a set partner key is the limit met: the site's message says which.
- **The stdio MCP server, after its outside audit** (outside review of #634, 18.12):
  - a refusal of the site's rate gate (401, 402, 429) is now the tool's error result (`isError: true`), opening with
    the site's message, with the x402 offer, its decoded v2 header or `retry_after_s` in `structuredContent`, and
    where a pass that covers the local server is bought (the site keys a pass by IP address).
  - an optional partner key in `POS_KEY`, sent as `X-POS-Key`; with none set, still no variable is needed.
  - `verify_stock_tokens` matches each row of the batch answer to the address asked, and answers nothing for a batch
    whose rows do not match, never moving a verdict onto a neighbour.
  - times come from the site's answer (its Date header, plus a cache's Age), never the local clock; `find_stock_token`
    no longer fills `registry_age_s` with null.
  - `verify_anchor` takes the newest day whatever the index's order, and names in `unread` any file the index lists
    that could not be read.
  - the tests boot a real site and hold every JSON-API tool's stdio answer equal to the site's own `/mcp` answer.
- **MCP tools open with the question they answer, list the verdicts first and carry a real example** (12.12). Every
  description now starts with when to call it, the question it answers in the agent's words and, in one line, what comes back, before the
  detail it already had; nothing about valid_until, code_fingerprint, untrusted symbol text, advice or the use of the
  data was dropped. `tools/list` puts `verify_stock_tokens`, `find_stock_token` and `get_stock_passport` first, then
  `check_before_buy`; the order is one list, `TOOL_ORDER`, and the landing page and the tools reference follow it.
  Every input schema carries JSON Schema `examples` with Coinbase's TSLAc on Base, which the server's own argument
  check accepts. The text returned at `initialize` opens with what to call first and why, on both servers.
  - docs/reference/tools.md: sections in the server's order, each with the tool's opener and example word for word,
    held by apps/mcp-site-tools.test.mjs.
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
- **A ticker resolves only when every list of the chain was read** (second review of the ticker form, 15.12). An exact
  match under a partial verdict, with no verdict, from a last good copy, or while a co-issuer list of the chain is
  unread is no answer (ask again, or pass the address): that list may hold the same ticker. The row resolved to must
  carry the ticker asked (its symbol, its ISIN, or Coinbase's symbol without its "c").
- **check_before_buy by ticker opens with its decision.** The sentence naming the contract the ticker resolved to comes
  right after ALLOW, DENY or UNKNOWN, never before it.
- **safe_buy says how code_fingerprint is made** (keccak256 of the runtime code, and for a proxy the slot, the
  implementation and its code) and how to read it on your own node. Its codes come from the closed list.
- **Tickers with no chain on `/api/signals` and `list_recent_signals`**: exact on both chains, both tokens join the
  filter. If a chain's list could not be read, the whole call is a 503 (unavailable) to ask again, never an answer from
  the other chain alone. The docs say so.
- The ticker fields say it right: a copied ticker resolves to the issuer's token, never to the look-alike, so a contract
  you already hold goes in as the address.
- `next` never contradicts the answer's own code: a passport with no verdict says ask again, never do not buy. A search
  answer that does not say which lists it could not read resolves no ticker. A throw while adding `next` or a fix line
  drops them and returns the answer, never an error after a paid call.
- **No Paid passes block on /status** (owner, 12.12). The page no longer shows a settlement count, the latest
  settlement or the settling wallet, and no chain is read for them: the background reader is gone, and
  `/api/status/payments` (read by our own health check, not listed on the API page) carries no `sales`. Paying is
  unchanged: the x402 challenge, the pass, settlement and the discovery documents.
- **Paid callers keep a reserve of the server's node answers** (owner, 10.12). simulate_buy, /api/simulate and
  check_before_buy share one cap on answers that ask the host's node; it was first come, so callers without a pass could
  leave a paying one with "busy". Where passes are sold, `STP_NODE_PAID_RESERVE` per cent of the cap (20 unset, a whole
  number from 0 to 80, anything else refused at start) is kept for callers with a live x402 pass or a verified partner
  key (`X-POS-Key`, the same check as its rate limit); the others stop at the rest. Paid is only a pass the server sold
  after its payment settled or a key it holds, never a payment header on the request.
  - The busy answer to a caller without a pass carries `skip_queue`: one line saying a pass skips the queue, with its
    price and the `/api/pass` link. Over MCP the line follows the error text. A server that sells no pass keeps no
    reserve and says nothing of paying.
- **/now: the "Chain vs issuer" column lines up** (22.12). A session pill ("pre-market", "after-hours", "closed") sat in
  the cell of every row whose issuer price was held since the close and pushed that row's number left, so the column
  was ragged and the same word repeated down the table. Now each row has a slot one character wide after its number,
  holding a muted `*` when that row's issuer price is held and nothing otherwise, and the session is said once, in the
  table's caption ("Pre-market: on a marked row the issuer's price is its last quote..."), shown only when a row is
  marked. Every gap ends at the same right edge in the table, and on a phone's card at the card's right edge, with the
  price beside it on the left. A screen reader hears "(issuer price held)" for the mark, not an asterisk. The token
  page keeps its badge.
- **The host's keyed node is spent where it should be** (outside review, 09.12).
  - Look-alike buyers: a node's 403 bars it from that one method for the run, not from every call; a node that still
    says 429 after its waits rests a minute instead of costing its waits on every call; a wide `STP_LOGS_RANGE_<CHAIN>`
    window goes to the host's own node only, and a keyless node is asked at the chain's default range.
  - The issuer mirror asks the host's range only of the host's own logs node; the built-in keyless node keeps its own.
  - `STP_LOGS_RANGE_<CHAIN>` is plain decimal digits inside its bounds; anything else gives the default.
  - simulate_buy, /api/simulate and check_before_buy: the whole server answers at most `STP_NODE_ANSWERS_PER_MIN` (60
    unset) answers a minute that go on to ask a node; past it, "busy" with Retry-After before any node call, and the
    caller's units are given back. A dry run stays on the host's node: it tells the node the buyer's wallet.
  - stp-web no longer receives `STP_LOGS_RANGE_*` or `STP_LOGS_RPC_ROBINHOOD`, which only the collectors use.
- **Anchor mirror:** a chain left with fewer than two independent witnesses (for example when the node the anchor is
  sent through is one of the witness operators) is said in the journal and fails the unit, as no day there can be
  confirmed. A witness is named by its operator, and two URLs of one operator that agree are one witness.
- **Dinari:** the confirming node reads its own dShare slots and compares them one by one, as it does the wrapped set.
- **/integrators and /api say the free minute the server runs now.** Both pages were built once and kept, so a
  temporary raise of the free rate never reached them; each now rebuilds when the rate changes, as /pricing does.
- /api takes every figure from the code: the batch price (one unit per so many addresses), the pass's rate against the
  free one ("10 times the free rate", or nothing while a raise reaches the pass's rate) and the widget's own limit.
- **The price recorder reads its tokens from the chain in batches** (node budget, 15.12: one `eth_call` a token was most
  of a run's node calls). Up to 20 tokens (`BATCH_TOKENS`) are read in one Multicall3 `aggregate3` at the run's pinned
  block, a batch cut so its calls fit one aggregate3 and no token's calls straddle two. Every call may fail alone
  (`allowFailure`), so a token whose pool reverts costs only its own pools. The rows are the same as before: each
  token's reading keeps its own calls and results, so its `price_evidence` replays alone, byte for byte. A batch whose
  call fails is no token's reading: each of its tokens is read alone when the run reaches it, as before, and a failure
  still counts token by token toward the breaker. The run row counts `onchain.batches` (Multicall3 calls) and
  `onchain.read_alone` (tokens read alone after their batch failed).
- **The price recorder pins one block a run, not one a token** (node budget, 14.12: every token's chain read began with
  two `eth_getBlockByNumber`, every 15 minutes on both chains). A run reads its tokens at the block its setup pinned for
  up to `PIN_REUSE_MS` (a minute), then pins again; a token's reading still goes to one node only: it reuses the run's
  block only through a fetch bound to the node that pinned it (`nodeFailover`'s new `.bound(node)`), so a block's hash
  and the data under it never come from two nodes. A reading that fails drops the pin, and the next token pins again as
  before; a node a block behind is still asked again. Each token is still read in one `eth_call` (Multicall3), and its
  evidence names the block, its hash and a `cast call` that gives back the same bytes.
- **`pool_not_drained_24h` judges every tracked pool of the stock in the route by its own life.** Aerodrome's quote
  often goes through a Slipstream pool of the stock that is not the deepest. Pool life tracked that pool, but the
  passport served only the deepest pool's life, so the rule was `unknown` (`pool_not_tracked`) and, being on by
  default, the only thing stopping such buys. Now each pool of the route that trades the stock and that pool life
  tracks must be alive, freshly read and hold no fall (`evidence.judged_pools`); hops between other tokens such as
  USDC and WETH are named (`evidence.other_pools`) and not judged. A pool of the stock pool life does not track still
  leaves the rule on the deepest pool alone (`deepest_pool_only`), and only when the deepest is in the route. A
  passport without `pool_lives` is judged as before.
- **`pool_not_drained_24h` holds for a route through the tracked deepest pool, with basis `deepest_pool_only`.** A
  quote whose route went through the deepest pool and any other pool (a KyberSwap split or hop) made the rule unknown
  (`pool_not_tracked`), and since the rule is on by default that made such buys unknown. Now the rule holds on the
  deepest pool's silence, with `basis: "deepest_pool_only"` and the route's other pools in `evidence.unchecked_pools`;
  the allow names it (`allow_basis: "partly_unverified"`, `unverified_rules`, the sentence), and `strict` leaves it held.
  A fall recorded on any pool of the route still fails the rule, and a route that does not go through the tracked pool
  stays `pool_not_tracked`. Serving the life of every stock pool, so each one of a route is judged, is the next step.
- **PosGuard (testnet) after an outside full review**, before the 14 days of testnet beats start; the guard is
  redeployed on Base Sepolia, since a deployed guard is never upgraded. The constructor probes every function the guard
  will call on each pinned contract and refuses a pin that does not answer; the B20 path reads `isB20Initialized`
  (created), not `isB20` (an address-range check); the policy registry is pinned exactly when Coinbase's factory is.
  Role proposals lapse 7 days after they become executable, and a new proposal for a role replaces the pending ones;
  a BEATER is granted after 6 hours (a HALTER still 48). Halt events say whether the lease moved, and cancellations and
  a cleared code change are events. Two beater keys run from launch.
- **Example consumers**: the vault reads its asset's decimals, refuses a stock whose issuer rule does not let it
  receive, and treats an unreadable receiver rule as closed (a dShare excepted); the hook never gates removing
  liquidity and refuses one quote token twice. `VerdictVerifier.allowsBuy` takes the request nonce the caller expects,
  so one signed statement serves one request of one consumer. The vault prices shares with 10^18 virtual shares, so a
  first-depositor donation strands nothing of a later deposit, and it is built only over a listed stock. A guardian
  proposal lapses like a role proposal, and only a live proposal is reported cancelled.
- The deployment now on Base Sepolia is marked as the previous version, to be replaced; the live checks of the fixed
  code run once a redeploy writes a fresh record.
- The testnet deploy simulates the guard's creation on the node before sending it, reads every pin back, and proves
  the Coinbase path with a B20 test token. Testnet only.
- **PosGuard (testnet) before its redeploy, after a second outside review.**
  - Deploy-time checks:
    - The constructor also probes the policy registry's `isAuthorized`, the second registry function the guard calls.
    - After anchoring its B20 test token, the testnet deploy checks the token-level reads on the real precompile: no
      pause, listing or identity flag, and a receiver rule that reads known and allowed under policy 0. The record notes
      that a non-zero receiver policy is not exercised on the real precompile.
  - Proposals:
    - A new role round reports every live proposal it ends.
    - A new guardian reports the proposals of the one before.
    - A new guardian proposal reports the one it replaces.
    - A lapsed guardian proposal is reported as cleared (`GuardianProposalCleared`) when the seat is emptied or
      re-proposed, and no longer blocks that account from a role.
    - Re-proposing the same successor only moves its delay.
    - An account named twice in one round is refused.
- **GuardedVault (example)**: for a B20 stock the vault reads the issuer's sender and executor policies for itself.
  It is not built, and takes no deposit, while those do not let it send the stock or cannot be read.
- The hook and the trust statement say what the guard does not gate: claims on stock already inside a pool or a vault
  (LP positions, ERC-6909 balances, vault shares) change hands without it. They also state that a token created by
  Coinbase's factory is Coinbase's only while that factory creates for Coinbase alone. A fork test checks the factory's
  create-path access control, its role admins and their holders, and that its other write functions refuse a stranger;
  it pins the implementation. The registry page says this pin is point in time.
- The beat job, the drills' send and tx steps, the examples deploy and the B20 test-token command refuse the record of
  a previous guard (pre_audit or superseded), and a drill step this tool sends is recorded only when it succeeded.
- The mutant harness runs each test unmutated first and counts a kill only for a named failing test, the expected one
  where a mutant names it; a compile error is not a kill. Testnet only.
- **The pre-trade layer for AI agents** (owner, 09.12). Proof of Stock no longer presents itself as a check of whether a token is real. The landing's h1 is now "The pre-trade layer for AI agents buying tokenized stocks.", with the line under it "We prove the token, quote your size, dry-run the swap and hold your limits, before anything is signed." and a main button, "Connect your agent". Under the line, one short sentence instead of two paragraphs: "Proof in every answer: the issuer's own list by its hash, the pool's quote at a pinned block, a buy simulated unsigned." The eyebrow is one short line, "RWA: tokenized stocks · Base", with " · Robinhood Chain" shown only where the page shows that chain. The old headline, "Is this stock token the real one?", is now the question the agent asks in the hero's MCP card. Each verb names one thing the code does: the issuer's list, by its hash, as read at a time; Aerodrome's quoter at a named block, with KyberSwap beside it; the very swap with a wallet address, never signed or sent; and the guard package's spending policy. The same words are in the page's title, description, link preview (a new og.png), JSON-LD, the web app manifest, llms.txt, the docs home, the MCP server's instructions and its registry description (server.json), the README and the Bankr skill. Tool names and routes are unchanged. The guard's own README and package description are not changed here: they ship with the package, so they wait for its next version.
- **/pricing calculator, from an outside test of about 35 cases.** Token checks are counted one by one unless "in
  batches" is ticked, so the price never drops as the count grows. Wallet scans name their chains: each chain alone has
  its own, higher node ceiling, and past a ceiling the meter says "talk to us" with the words. At 24 busy hours there is
  no "rest of the day free". Several addresses get a count (2, 3, 5 or 10): the passes for all of them, the fewest
  wallets that can buy them (one wallet keeps two addresses paid with 10-minute passes bought every 5 minutes), and the
  30-day key compared where it is sold. Beside the result: the scans' daily cap in one line (coming, or enforced), and the node's
  share of simulated buys only once it is enforced. Scans from several addresses also meet what the whole site serves
  (every caller together share the scans' node budget): past it, the answer is "talk to us", never a pass. Where passes are sold and the scans' paid reserve is enforced, free addresses together meet what is left for unpaid callers. "u = units" is said once, the meter's zones no longer share a figure, and a line says the
  estimate takes busy minutes as runs and that History is priced apart.
- **Shorter words.** The several-addresses note reads as a line of figures, with the 30-day key in a sentence of its
  own; the foot says the runs and History in two short sentences; slider 2 says tokens while batches are on; the result
  box has no empty space at its foot.
- **The hero says "One token check a second, free."**: a passport or a simulated buy costs more units.
- **The many-addresses answer states the real wallet rule**: a pass is the paying address's, and one wallet keeps
  passMinutes / cooldown addresses paid, not one each.
- **/pricing: the tier row is about half as tall** (23.12). The 30-day key card keeps its title, its rate, its price,
  three lines and two buttons side by side. What else the key opens, the two ways to buy it and its terms move to a
  "How to buy the 30-day key" fold right under the row. The pass card keeps three lines: the room kept for live quotes
  when the node is busy is now a question further down. No figure and no payment path changed.
- **/pricing calculator, simpler** (23.12). Four choices: "with a wallet" is a toggle on the simulated buy. One
  checkbox for several addresses or serverless (the same arithmetic as before), which points to the 30-day key where it
  is sold. One sentence under the verdict. A slimmer meter. The question says the calls are each address's. The money
  is always in cents. The result boxes stay put while the sliders move.
- **Pricing in the site bar**, after Docs, on every page; the footer keeps it under Company. On narrow phones the tabs
  sit closer and the scan keeps its radar alone, so the bar still fits on one row from 320 px.
- **/pricing has a new layout.** A hero ("One check a second, free."), then three cards: Free first and loudest; the
  10-minute pass, for the address that paid, with its paid batch, History and room kept for live quotes when the node
  is busy; and the 30-day key: 600 units a minute shared wherever your agent runs, look-alike cases 15 to 30 days old,
  live signals and webhooks, and, said on the card, the paid batch and History it opens with no pass bought. The key's two ways to buy are either one:
  an agent's own wallet at `GET /api/key30`, or a browser on the Impostor Report. Under the cards is a cost
  calculator: what your agent mostly calls, how many calls a minute when busy, for how many hours a day, and from how
  many addresses. It gives about a day and about a month in USDC. Token checks past the free minute are counted as
  batches. A wallet scan costs its 15 units like any call, so a few a minute are free and a pass covers more, up to
  the ceiling node load sets for each caller, paid or not. From several addresses, in the pass zone, it says each
  needs its own pass paid from its own wallet, since one wallet buys a pass at most every 5 minutes, and names the
  30-day key as one shared limit where it is sold. The units table is folded under the calculator. Then
  come the three x402 steps and the questions, including how much an agent can spend without you (a pass bought
  while one is live adds its minutes to it, which on History can happen within 10 minutes), MCP, and several
  workers on one key. The list of paid calls has left the page; `/openapi.json` and the Pay per call guide are linked
  from its foot. Every figure comes from the rate limiter's constants, the sold key's terms, the x402 configuration or
  the scan budget, and the page reads in full without JavaScript.
- /pricing states the daily cap on wallet scans from one address, from the figure the server runs, while it is
  being phased in (for now a scan past it is still served) and once it is enforced. A pass or a 30-day key is never
  held to it; while the rule is off the page does not mention it.
- The page has a glass look: soft colour glows behind it, translucent cards tinted their own colour, and a units meter
  under the calculator. With reduced transparency it uses solid fills.
- A browser test opens /pricing at 1440, 768 and 375 px, in the dark and light schemes and with reduced transparency.
  On a wide screen the cards share one row; on a tablet or phone they stack. Nothing overlaps or spills, the meter's
  labels fit, and there is no sideways scroll. Every text on a tint reads at 4.5:1 or more, and the calculator runs
  under the site's CSP.
- The 30-day key's terms say its rate (600 units a minute, shared by every address it is used from) on every surface,
  and, on sale, where to buy it, marking a test-network price as such. `/openapi.json` lists `/api/key30` at its own
  price while the key is on sale, says to write to us while it is not, and is cached for five minutes, as `/llms.txt`
  now is. `/llms.txt` keeps two windows apart: the MCP look-alike list's 7 days and the case events' 14 free days.
- **The wallet promises of simulate_buy and check_before_buy are now tested as behaviour, not only as words.** Against
  the real server and a fake KyberSwap, on both chains, over HTTP and MCP: without a wallet nothing sent out names an
  address but the token, the stable and the contracts the code names; with one, the full address is in no line the
  server logs or prints and in no file it writes, in every directory it is set to write to.
- **The logo refresh command:** a list that does not read, and Ondo's CSV link redirected off Dropbox, each exit 1, run
  through the command itself.
- **CI:** a pull request closed or merged cancels the run still going on its branch.
- **The 30-day key's terms follow its sale everywhere they are said.** On sale, /pricing, `/api/impostors`,
  `/denylist.json`, `/llms.txt`, the history answer's note and the 403 of `/api/history/cases` say the key is 50 USDC as one x402
  payment, with no "planned" and no letter to write; not on sale, the planned terms as before. The OpenAPI description
  and the reference docs, written once, say the terms in a way true in either state and point to /pricing.
- **`/.well-known/pos-eas-attesters.json` and `/.well-known/pos-verdict-keys.json` reach the site.** /record linked the
  attesters file, which the server refused as a dot-path; both are now served, and /record says the attesters are on
  the Base Sepolia test network only.
- On Robinhood Chain, a KyberSwap route through a stock pool that pool life does not track is asked once more. The
  retry is restricted to the venues of the route's tracked stock pools (`includedSources`; KyberSwap's routes API has
  no filter by pool), and its answer is taken only when every stock pool of its route is tracked. Otherwise the first
  answer stands, as before. A route with no tracked stock hop names no venue to restrict to, and is not asked again.
- **robots.txt now refuses the crawlers that collect pages to train models** (owner, 21.12). They are named in one
  group with `Disallow: /`: `GPTBot`, `ClaudeBot`, `anthropic-ai`, `CCBot`, `Google-Extended`, `GoogleOther`,
  `Applebot-Extended`, `meta-externalagent`, `FacebookBot`, `Amazonbot`, `Bytespider`, `cohere-ai`,
  `cohere-training-data-crawler`, `Diffbot` and a few smaller ones. The search and answer crawlers (`Googlebot`,
  `bingbot`, `OAI-SearchBot`, `ChatGPT-User`, `PerplexityBot`, `Perplexity-User`, `Claude-SearchBot`, `Claude-User`,
  `DuckAssistBot`, `Applebot`, `meta-externalfetcher`, `MistralAI-User`) stay in their own group with `Allow: /`, and
  each group carries a comment saying which it is. This sits on top of the TDM reservation (`tdm-reservation: 1`,
  `/.well-known/tdmrep.json`), which is unchanged. `docs/legal.md` "Use of our data" says it, and the data-use test now
  checks both groups.
  The crawlers of Chinese search and AI companies are refused in a third group (`Bytespider`, `TikTokSpider`,
  `PetalBot`, `Baiduspider`, `Sogou`, `YisouSpider`, `ChatGLM-Spider`, `KimiBot`,
  `Kimi-SearchBot`, `DeepSeekBot` and a few more): the site has no Chinese audience. Each token has its source named in
  `apps/stocks-seo.mjs`.
  The 360 crawlers are asked to stay out too, but their names contain digits, which a strict RFC 9309 parser may ignore.
- **No Tenderly gateway, and the owner's own nodes from one file** (owner, 09.12). The keyless Tenderly gateway is no
  longer a node of any default. Base logs come from the host's own node (`STP_LOGS_RPC_BASE`), else dRPC's keyless
  endpoint, with publicnode as the last resort. The keyed URLs (`STP_RPC_<CHAIN>`, `STP_LOGS_RPC_<CHAIN>`) live in
  `/etc/pos/rpc.env`, which the owner writes himself and which systemd reads for stp-web, stp-mirror, stp-peg,
  stp-health and stp-impostors. A URL is never logged or shown, only its operator's name.
  - **One operator is one vote.** A keyed node and its operator's public endpoint (lb.drpc.live and base.drpc.org) are
    counted once wherever two nodes must agree: the B20 pair and its third, the issuer mirror's second source, an
    anchor's witnesses. The B20 pair is now the logs node plus publicnode, and the third is Base's own public node.
    Base's witnesses are publicnode and dRPC.
  - `STP_LOGS_RANGE_<CHAIN>` widens the block span of one log query for a paid node (issuer mirror, look-alike buyers).
    Without it the defaults stay as they were, and a value that is not a whole number in bounds is ignored.
- **/stats "Upstream today" splits HTTP errors by class**: 429 apart from the other 4xx and from 5xx, beside the total,
  so a node that throttles is told from one that refuses or breaks. Hosts are kept by name only, as before; a day file
  written before the split shows its total with empty classes.
- **/scan: the scan animation keeps a small, fixed height** (owner, 18.12). It drew one cell per contract read, about
  2,000 on Base and 4,200 on Robinhood Chain, so every scan pushed the verdict screens down. Now each chain has a strip of
  at most 96 cells, each standing for an equal share of its contracts, and the two strips sit side by side where there is
  room. The counter keeps the exact numbers. When the scan ends the strips fold away into one line of counts, and the
  verdict comes up under the form, with the holdings listed below it with their names and links. On a phone the strips
  are shorter and the verdict puts its seal beside the words.
- The scan page's browser test checks this with every contract we know on both chains: the strip height while it fills,
  the fold, the holdings within 1.5 screens of the top, and on a 1366×768 laptop the verdict on screen with no scroll.
  Its locks pass `--required`, so a runner with no browser fails them.
- **/scan health: warnings are never dropped.** A trading halt the issuer's feed reports is always shown, even when that feed's price is held, undated or not usable for a value; only a priced, current feed is read as "not halted". A transfer restriction comes from the token contract's current read; one only an older read saw is shown as an earlier sighting, not re-read. An issuer price with no age of its own carries no time. The API reference lists every reason a pause or restriction was not checked.
- **/scan: each original is one row with its dollar value** (owner, 22.12). The row reads the amount held and its value:
  the issuer's current price, or while the market is closed its last price, said so ("last price, market closed",
  "pre-market", "after hours"), with the price per token and its time on hover; a dash when there is no price. The
  grid of value, pool, reserve, status and on-chain blocks is gone from the card; under the row there is at most one
  line, red or amber, and only when something was found: a halt, a pause on chain or by the issuer, restricted
  transfers, a pending split, a pause an earlier read saw, or a pool past the signal feed's deviation line. Sources,
  times and every reason stay in the Passport and the API. The verdict adds the originals' total value, the rows with
  no price counted, never as $0.
- **`/api/scan_wallet`: `holdings[].health.value.last`** while the market is closed: the issuer's last price given
  apart, `price_source: "issuer_last"` with `as_of`, at most four days old; `usd` keeps its meaning and stays `null`
  then. `pool_vs_issuer.frozen` says a pool that has stopped trading even when no ratio is given.
- **Token pages** (outside review, 18.12): when no look-alike was flagged, the answer to "Are there tokens not
  authorized by the issuer?" now covers only the issuer lists we read and what we flagged. It no longer rules on a
  contract we have not seen.
- **A ticker page opens with one sentence to quote:** the tokens authorized by their issuers at their contracts, when
  they were checked, and how many look-alikes flagged in the last 14 days, not authorized by the issuer, copy the ticker (counted on the chains whose
  lists were read). Its FAQ asks whether each token is authorized by its issuer, and says that "authorized" here means
  the exact contract is on the issuer's own published list. "Authorized" (in the first sentence, the FAQ and its "Yes") is said only from a list read lately, and a
  token at another address is called not authorized only when that list names no other contract for the ticker; any
  other contract it names, listed or held, is named first. The first sentence counts look-alikes flagged in the last 14
  days, and only on the chains it names as counted, the chains whose every list was read.
- **The sitemap's dates are when a page changed.** A ticker page carries the day its issuer listing, verdict or
  look-alikes last changed, the Impostor Report the day its newest look-alike was first seen, a guide the day it was
  checked; only /now, /history and /status carry the build day, and no date is ever after it. It now also lists
  /agent-test, every public how-to and explanation, and the guides, and becomes an index of `/sitemap-<n>.xml` parts
  past 1000 URLs. It is built at most every 10 minutes.
- The structured-data test expects AboutPage, DefinedTermSet and DefinedTerm, and the JSON-LD validator knows what
  each requires.
- **Search results may show a page in full** (SEO, 23.12). Every indexable page says
  `max-snippet:-1, max-image-preview:large, max-video-preview:-1` in its robots tag; a page out of the index still says
  only `noindex`, and a page that already says its own robots keeps that one tag.
- **Headings in order** (SEO, 23.12). The home's sections are `h2` under its one `h1` (they were `h3`), the dry run's
  proof sections `h3`, and the guides index lists its guides under an `h2` that only screen readers and crawlers see.
  Same look: only the levels moved.
- **The Organization says its slogan and what it knows about** (SEO, 23.12): the site's headline, and the subjects its
  pages already cover, in the JSON-LD of every page that names it. No person is named.
- **Structured data checked in a test** (SEO, 23.12). `apps/jsonld-check.mjs` holds the validators' rules for the types
  we write (required properties, references that resolve, absolute https URLs, ISO dates, breadcrumb positions, FAQ
  answers, headline length); `apps/structured-data.test.mjs` runs it over every page in the sitemap.
- **A browser at an address with no page gets a page** (SEO work, 22.12). It used to get the API's JSON error. It now
  gets "Page not found" with links to Now, Impostors, Scan, Docs, Guides and the API reference, and a contact line;
  still a 404, noindex and never cached. Programs (no Accept, `*/*` or JSON first) get the same JSON as before, and
  the API, `/mcp` and `/verify` answer JSON whatever they are sent. A missing docs page or guide gets the same page.
- **Every section says what it is to a search engine** (SEO structure, 12.12). The site's sections (`/`, `/now`,
  `/impostors`, `/demo`, `/docs/`, `/api`, `/history`, `/status`) each get a title that names what the page gives, in
  the form "What you find · Proof of Stock" ("History" and "Status" alone said nothing), and a meta description of 120 to
  160 characters, the length a search result shows; og:title and og:description say the same. The docs home is no
  longer titled by its README heading or described by a first line cut mid-sentence. The Impostor Report names the most
  copied stocks only while its description fits.
- **The sitemap names the site's structure, not every file.** The sections come first, in the header's order, each with
  a `lastmod` (the release for the home, the docs, `/demo` and `/api`; the day it is built for the live ones), then
  the key docs, then one `/token/<TICKER>` page per listed share. No URL in it carries a query: a passport by its short
  link (`/?base=NVDAc`) is a view of the home, and its share's `/token` page is the page of its own. The changelog, the
  legal page and the narrower how-tos stay linked from the docs, out of the sitemap.
- The site's JSON-LD `WebSite` is also known as `proofofstock`.
- **stp-web's memory cap is 512M** (owner, 23.12): its RSS sat at the old 384M cap. `MemoryMax=512M` in
  `deployment/systemd/stp-web.service`.
- **`simulate_buy` and `/api/simulate` answer sooner, and say when they cannot** (latency audit, 18.12).
  - The quotes of one answer are read at one block, pinned once and shared by every quote of the answer (the buy, the
    sell-backs, the sizes) and by the answers that start within a second; each quote used to read the head again
    itself. The answer still names the block its quotes were read at, and every read is pinned to it by hash, so
    nothing older than that block is used. `STP_SHARE_HEAD=off` is the way back.
  - Two answers asking the same quote at the same moment share its one read; only an answer is shared, never a failure.
  - The sizes beside the one asked read the reference and the first probe side by side (the same probes, no new call),
    and start no new probe after 4 s: what was found is said with `complete: false`.
  - The parts' deadline is 8 s from the request's arrival (was 20 s; `STP_SIMULATE_BUDGET_MS`, 2 to 20 s). An answer not
    assembled 1 s later is not sent half made: it is the new error code **`simulation_timeout`** (action
    `ask_again_later`, a 503 with `Retry-After: 2`), with no verdict, price or dry run. `check_before_buy` and MCP pass
    it on as it is.
  - A 503 of the server's own says why in a new field, `cause`: `node_busy`, `aggregator_busy`, `simulation_timeout`
    (`reason` keeps its meaning, a fact about the token). A busy or timed-out answer keeps only 3 units of the call.
  - No new paid RPC call: the shared head is the same two reads a quote made before, made fewer times.
- **The request counter in /stats names every API route** (`api/check_before_buy`, `api/scan_wallet`,
  `api/history/series`, `api/status/b20`, …) from one closed list the router is held to by a test
  (`apps/api-routes.mjs`); an id in a path is never a key, and an unknown path stays `api/other`.
- **A release restart drops nothing.** The site stops accepting at once, finishes what it took (each answer with
  `Connection: close`), and exits; one request still running after 10 s (`STP_DRAIN_MS`) is cut so it cannot hold the
  restart, except one that carries an x402 payment, which may run to 140 s. Connections meanwhile wait in the socket
  systemd holds (`stp-web.socket`) for the next process. nginx never sends a POST again. `apps/graceful-restart.test.mjs`
  fires requests through a restart and counts drops. No host step once the socket is installed (deployment/RELEASING.md
  "A restart drops nothing").
- **simulate_buy and check_before_buy say, where the wallet is typed, that it goes to KyberSwap.** A passed wallet is sent to KyberSwap's swap builder and the chain's node for that one answer and kept nowhere; leaving it out sends no address (owner, 20.12).
- **The site bar on a phone: "Scan a wallet" is a quiet item in the tabs' row** (owner, 19.12). Below 561px it was a
  full-width pill with a gradient rim on a row of its own under the tabs. Now it follows Now, Impostors, Demo Agent and
  Docs as "Scan" with a small radar, in their type size and colour, with no rim and no extra row. At 364px and under it
  keeps the radar alone, and its link keeps the name "Scan a wallet". Wider screens are unchanged.
- `apps/site-bar-phone-browser.test.mjs` checks the bar at 320, 362, 375 and 390px on the landing, /now, /scan,
  /impostors and a docs page:
  - the bar is no taller than its two rows without the entry;
  - nothing wraps, spills or overlaps;
  - the entry has no rim or gradient, and the tabs' type size;
  - on a desktop it keeps its pill.
- **/scan on a phone** (owner, 19.12, an iPhone screenshot):
  - the bar has no "Scan a wallet" on /scan itself, at any width: the page's own form is the scan;
  - the wallet field is the form's main element: a 56px box with a rim and a lighter ground of its own, 16px type so iOS
    does not zoom in on focus, the placeholder "Paste a wallet address (0x…)", and the Scan button under it, the whole
    width. The chain choices and the privacy line are as they were.
  - the same browser test checks it at 375 and 390px: the field at least 44px tall and at least 40% of the field and
    button block, the button below it, the 16px type, the rim, the placeholder, and no bar entry on /scan.
- **The free signals page shows the newest of each signal type in turn** instead of the newest 20 overall. A burst of
  one type (look-alike pools) no longer hides the rest. `selection` names the order (`newest_round_robin_by_type`; a
  partner key's page is `in_order`). `has_more` is also true when signals were left out to make room.
- **`get_data_freshness` and `/api/status` cover more readers:** the B20 reader, pool life, the code reader and every
  co-issuer list. A part that is not run on this server is `off`, and it does not count against the whole.
- **`issuer_factory` names its known limit.** On a chain where only one RPC operator confirms the factory's events
  (Robinhood Chain: no second public RPC is known), every answer carries `rpc_sources: 1` and a `known_limit` sentence.
- **Stamp checks after outside review.** `scripts/receipt-check.mjs` refuses a Stamp whose verdict differs from the
  free receipt it signs (a "listed, allow" statement over a receipt saying impostor, and the reverse), beside the hash,
  token and chain it already compared. `--record` says plainly that it reads no anchor yet: a Stamp by a key revoked
  since fails it (`revoked_unanchored`), never passes on its signature alone.
- **The signer's socket reaches stp-web only.** Its group goes to stp-web's processes by a host drop-in
  (`SupplementaryGroups=stp-signer`), never to the user every site-side unit runs as.
- **The site holds the signer's answer to the question asked** by value, whatever key order the signer builds it in,
  and its tests now feed it answers that differ in the verdict, block, lists, receipt and reading.
- **The signer is not installable yet.** The runbook says so first: it may be installed only after stp-web runs under
  a user of its own, a separate change that will carry the install steps and their check. Until then the steps are a
  plain-text design reference.
- **`receipt-check` usage errors and unreadable files exit 4, not 2.** Exit 2 now means "expired", as the signed
  formats need.
- **/stats says what it counts** (outside review, 10.12). The page and the Server tab say how many times the process
  started today and that the day's counts are kept across the restarts; a restart the same day reads the day's labels
  back from its file; today's callers (memory only) say "since HH:MM UTC (restart)". The Recorder banner judges the
  last hour of runs per chain, with a warning and the count for a stopped run or a burst of 429s. "Came from" is kept
  per day for page loads too (host only) and shown over the days of the page. The server's by-day table says which days
  were before collection began, from the files.
- **/stats laid out again, by the owner's spec of 23.12** (stages 1 to 3). One period switch (Today, Yesterday, 7 days,
  14 days); a status line that is green or lists each problem as a link to its System section (recorder, exam, 5xx,
  the payers' chain read, the own-address list); six tiles (People, Agents with calls, and the four of the week); five
  tabs (Overview, Audience, Agents, Product, System). Every block is drawn once, on the tabs the spec's move table
  names, so nothing is shown twice. Today is no longer set against a whole yesterday ("day not finished"), averages
  leave today out, sums over 7 and 14 days say person-days, and summed day tops say they are approximate. Lists and
  tables scroll inside their own box (a list shows every row and its count; a table keeps its head), replacing the
  no-scroll rule of 11.12; an empty block is not drawn and each tab says in one line what it left out and why. Values
  under bars are short (1.2k) with the exact one on hover. Still no script and the same CSP. The two-handle day range
  (stage 4) is not built yet.
  Over 7 and 14 days the People and Agents tiles say they take in today so far, and the small line draws today as an
  open dot.
- **"Up to date" means within one and a half times a part's schedule** on /status and in `get_data_freshness`: the impostor list, rebuilt every hour, is "Running late" past 90 minutes, no longer only past two hours. The alert thresholds are unchanged.
- US spelling: "recognize" throughout.
- **Telegram bot: a ticker shows every chain it is listed on.** Base first, then Robinhood Chain (owner, 20.12); before, Robinhood Chain showed only when Base had none.
- **A bare ticker on Base decides Coinbase's token** (22.12). For `check_before_buy` and `simulate_buy`, a ticker such as
  `NVDA` that names both Coinbase's `NVDAc` and another issuer's `NVDA` now takes Coinbase's, whose list publishes its
  pause state, instead of the other issuer's, which is refused as `paused_unknown` every time. The other token is named
  in `also_listed` (address and issuer) and in one sentence after the summary that names the address taken. Only for
  that shape: Coinbase's symbol less its "c", the others by their literal symbol, the same share when both ISINs are
  known. Two lists with the same literal symbol, or two of Coinbase's own tokens, are still refused as
  `ticker_ambiguous`. Never on a list not read fresh, for an ISIN, or when any row the ticker names is in its listing
  hold; the passport, search and signals resolve as before.
- **`check_before_buy` without a wallet says how to clear `buyer_unknown`.** When `transfers_allow_buyer` is unknown only
  because no buyer was given (Robinhood Chain's not-paused token, or Base's restricted B20 token), `next` offers
  `pass_wallet` (the same call with `wallet`) instead of asking again as it is, and the summary ends with one fixed
  sentence saying so.
- **The share card and page say how far back the look-alike count goes** (outside audit, 17.12).
  - The count covers look-alikes first seen in the last 14 days (the public window). The card, its alt text, the page
    and its FAQ answer now say "in the last 14 days" instead of a bare "No look-alike flagged" or "right now".
  - That line is never drawn green; a test reads its pixels.
  - A signed card link is cached five minutes, not a day, so a worse verdict is not held in caches for a day.
  - A co-issuer source not read at all now has its own fixture and lock.
- **Every public page reads in one type scale, taken from /agent-test** (owner, 09.12). Body text is 15px, secondary
  text, tables and code 13px, section titles 26px (22px on a phone), the title of a data page 32px; the dense tables of
  /now and /token keep 12.5px so their widest row still fits a 1024px window. Docs prose stays one step larger, 18px,
  for long reading. The scale is written once in `style.css` as `--fs-*` steps in rem, so a larger default font in the
  reader's browser enlarges every page; a test fails on a size written anywhere else.
  - Two page widths instead of six: 980px for text pages (the landing, /status, /history, /demo), 1120px for pages
    built round a table or cards (/now, /token, /impostors, /api, /agent-test, /lab).
- **New modules are typed, and CI holds it** (owner, 22.12). One type check runs `tsc --strict` over every file that
  carries `// @ts-check` (`npm run typecheck`; `tsconfig.json` for the Node code, `tsconfig.browser.json` for the
  site's scripts), found by scanning the tree. A ratchet fails CI on a new module under `apps/`, `evm/` or `scripts/`
  without the line, or a typed one that loses it; the list of older modules without it, `scripts/ts-unchecked.txt`,
  only shrinks. No build step: the code that runs is the code in the repository. The rule is in
  `docs/CONTRIBUTING.md`.
- **The legs and sizes of simulate_buy are type-checked** (owner, 22.12). `evm/core/stocks/simulate-legs.mjs` and
  `apps/simulate/sizes.mjs` carry `// @ts-check` with JSDoc types for the quote, sell-back, dry run, leg, probe and
  sizes blocks they read and write, and come off the list of untyped modules. The answers are unchanged.

### Removed
- The drawing's and the seal demo's scripts (`flow.js`, `seal.js`) and their styles, now that neither block is on the
  page.

### Fixed
- **`/stats` can be read at 100% zoom** (owner, 11.12). The page was held to one screen, so a tab's panel got the height
  left under the weekly block and the tiles: charts a few pixels tall and cards that scrolled inside themselves. Now the
  page scrolls and every block is as tall as its content; text is 12 px or more and wraps instead of being cut; a wide
  table, and a chart on a phone, scrolls in its own strip with a shadow at the edge; a phone no longer gets a page wider
  than its screen; a click on a tab no longer scrolls back to the top. Layout only: no number changed.
- **A node that hangs is left for the next one** (outside audit, 09.12). The callers give a chain call 5 s, and a node
  that held it that long used up the caller's time, which the failover read as the caller giving up: the hung node was
  never left or cooled. The failover now owns each try's time, the first one 3 s, or 60% of the call's own time where
  the caller says it (the recorder's reads do, of their 5 s or 15 s), so a hang moves to the next node with time left;
  the caller's own timeout cools the node that held it, while a cancellation cools nothing. A node's answer is read at
  most 8 MB, with one node as with several; a larger one is the node failing. Each of the recorder's readings (the pool
  book's setup, each token) is one node's, and with no next node its one try gets the caller's whole time: the block it pins and the calls that read it come from the same node, so the
  evidence's block hash is the block the data was read at. The dry run's block pin carries `requireCanonical`, as the
  quote's does.
- **The recorder reads the chain through the same node list** (peg audit, 05.12). A node that rate-limited or dropped
  the recorder's calls left that run's readings to the aggregators alone, with no chain price and no evidence. Its chain
  calls (the pool book's setup and every token's read, at the block the run pinned) now go to the next node the host
  names in `STP_RPC_<CHAIN>_FALLBACK` when the first one itself fails, as `simulate_buy`'s do; each call is answered whole
  by one node. The run row counts the switches (`onchain.node_switches`). With no list, or `off`, it keeps one node.
- **check_before_buy over MCP answered a plain HTTP 500 on an internal error**, not the tool's error result: its call was returned unawaited inside the try, so the rejection passed the catch. It is awaited now, and counted like the others.
- **The Impostor Report during an outage says "unknown", never 0** (overnight audit, 09.12). With no chain's list read, the figures said 0, the link preview and the ready post said "0 contracts pose as…", and `/impostors/card.png` drew "No look-alike on the list right now" and was kept 10 minutes. Now each figure says unknown, the preview and the post give no count (with one chain read, they count it on that chain only), and the report picture is a 503 kept by no cache until a list is read. A link to a token that is not a case says "not on the list" only where its chain's list was read, and "cannot be checked right now" otherwise; the chains not read are part of the report page's cache key, so a page built during an outage is not served once the list is back.
- **Who bought the fake moves on through a busy window, and says when it stands still** (overnight audit of #418, 09.12). The senders of a window were asked within the run's budget but never fitted to it, so one block with thousands of senders spent every hourly run, committed nothing, and each run was booked as good. Now the senders asked are fitted to the budget (200 at least): a busy window is cut at a block, and one block that alone holds more is read with the senders that moved the look-alike most, the rest counted (`senders_unchecked` in the buyers file, a count only). A run is good only when it moved a cursor on or had nothing left to read, so `as_of` no longer moves on a stalled run; six hours without progress fail the unit, and `/api/status` carries `impostor_buyers_age_s`, which health-check alarms on past six hours.
- **The report picture with one chain not read names it, and is kept a minute, not ten** (audits of #439, 09.12): it drew the chain read alone, named neither, and with no row there said "No look-alike on the list right now." for ten minutes. Now it names the chain not read and whose figures it shows ("ROBINHOOD CHAIN NOT READ: FIGURES FOR BASE ONLY"), never says no look-alike while a chain is not read, and is redrawn soon after the chain is back. A case picture, of its own row, is still kept ten minutes.
- **A ticker page never calls a share unlisted on a chain it did not check** (audit of #408, 09.12). While one chain's issuer list has not been read lately, a ticker found on no chain that was read is a 503 to retry (`retry-after: 60`, `no-store`), no longer a 404 "No issuer lists a token" that could stand for a share listed on that chain alone. A page that is served says which chain was not checked in its first paragraph, its FAQ and JSON-LD, its title and its description, and rules out other contracts only on the chains it read; the "none flagged" look-alike answer waits until every chain is read. A co-issuer's list not read lately (Ondo's on Robinhood Chain) counts the same way, and a cached page is kept per set of lists not checked, so one built while every list was read is not served once one is not.
- **A node that cannot answer no longer makes `simulate_buy` answer `unknown`** (outside QA and audit, 05.12). Each chain
  read through one node, and a rate limit or a dropped call left the quote, the sell-back or the dry run `unknown`, the one
  retry going to the same node. A call the node itself failed now goes to the next node the host names in
  `STP_RPC_<CHAIN>_FALLBACK` (comma-separated, https only, in order). There is no built-in second node and the public node
  is not put behind a custom one: a dry run with a wallet tells the node the buyer's address, so only the host's list says
  who may see it. With no list the chain stays on its one node, as before. A revert, a gas answer or invalid params is an
  answer and never moves; the reads that must agree stay pinned to one block. Every node failing is still `unknown`,
  never an allow.
- **No look-alike case opens while a co-issuer list is not read** (outside audit, 09.12). On Robinhood Chain a run that could not read Ondo's list held back only the Ondo tokens that list had closed before; an Ondo token the archive had never seen opened a case, and that past day would answer impostor for good from an append-only archive. Now such a run opens no case and changes no kind on any token (closes still go in, and a missed open is made up on the next good run), asks the chain for no text, and fails the unit with an ALARM line instead of a warning.
- **stp-health alerts when another issuer's list on a chain is not read** (post-deploy audit, 08.12). While a co-issuer list (Ondo on Robinhood Chain) is not fresh, `/denylist.json` is 503 for both chains and the chain gives no look-alike list, and nothing told the owner. `/api/status` now carries `co_lists` per chain (issuer, age, fresh, whether the last read failed), and `stp-health` raises `co-list:<chain>:<issuer>` until the list is read again. A test pins that the denylist's 503 is not cached. Locks `tests/locks/health-co-list` and `tests/locks/status-co-lists`.
- **Low notes from the audit of the follow-ups** (08.12). `ship.sh` refuses a commit with no `scripts/deploy.sh` before the upload, and the host refuses an empty one, instead of running an empty script that exits 0. `deploy.sh` removes its private copy of the archive however it ends (a full disk under `set -e` left it behind). The shared alert state lock is broken by moving a stale lock aside atomically, a fresh one caught in the move is put back, and a writer removes only a lock it made. stp-health's alert for a purchase with an unknown outcome tells the owner what the client was told. `@proofofstock/guard` 0.4.4: README only, the `unknown` row no longer lists a malformed answer among what `failOpen` lets through.
- **A pass purchase with an unknown outcome promises no pass on a retry** (pre-merge audit, 08.12). The 503 told the client to send the same payment again; but when the payment module fails after the settlement went out and before it recorded it, that retry is refused as already used while the USDC has moved. The answer now says not to sign a new payment, that the same request again gives the pass if the payment is found, and where to write with the transaction if it is refused. Each entry in `/api/status/payments` `purchase_unknown` carries the minute only and a running number, and stp-health keys its alert on both, so two failures in one minute are two alerts. The route stays public: stp-health reads it from outside the site, and it names no client or payer.
- **A deploy runs a deploy.sh that came from the repository, not from the host's incoming directory** (pre-merge audit, 08.12). `scripts/ship.sh` sends `deploy.sh` of the commit it ships into a fresh private directory on the host and runs it from there with no stdin; the incoming tree is still unpacked, for the deploy.sh of an older commit on a rollback. `deploy.sh` copies the archive once into a private directory and checks and unpacks that one copy, so it cannot be swapped between the check and the read. After a deploy that went through, ship.sh removes the uploaded archive and tree itself, which an older deploy.sh would leave behind.
- **The alert state is never written without its lock** (pre-merge audit, 08.12). `scripts/lib/alert.mjs` wrote the shared alert state anyway when it could not get the lock in time, and on Windows took a lock file being deleted as no lock at all, so one of several writers could lose another's entry (seen as a flaky health test, and able to fail the host's deploy gate). Now a writer waits with a jittered retry, and past the wait skips its record with a logged warning: the alert itself is still sent, and at worst said again next run. A rename over a file another process holds open is tried again briefly.
- **The anchor and the exam, after the audit of their fix** (pre-merge audit, 08.12). A day whose calendars all failed on the first run is no longer left unstamped for good when a day file is appended to before the retry: a manifest no calendar has stamped, whose every file is an exact prefix of the file now on disk, is built again and stamped; a manifest whose hashed bytes are not the start of the file is still refused. The manifest is read once, and the bytes checked are the bytes sent. The exam's push gets the token for that one command (`git -c`), never written into the checkout's git config.
- **`@proofofstock/guard` 0.4.3: failOpen is for an outage, not for a wrong answer** (pre-merge audit of 0.4.2, 08.12). A listed answer that comes back malformed (a symbol not in the shape of a ticker, an answer about another address) is `unknown` and never bought, `failOpen` or not: the server answered, wrongly. An address on the issuer's own list whose record there gives no ticker-shaped symbol is `unknown` and not bought either, so the symbol check is never skipped. The README now says what `failOpen: true` still allows: an answer the guard could not check at all is bought on the site's word.
- **A pass purchase the payment module fails on is answered, and the owner told** (outside audit, 08.12). The module may have sent the settlement before it failed, so the outcome is not known: the client now gets `503` with `pending: true` and `Retry-After: 30` and is told to send the same payment again (one authorization settles at most once), not a bare `500`; the site logs `[x402] ALERT purchase outcome unknown`, keeps the route and the time for a day in `/api/status/payments` (`purchase_unknown`), and `stp-health` raises an alert for each.
- **A deploy proves its tree, and a failed restart is a failed deploy** (outside audit, 08.12). `scripts/ship.sh` hashes `git archive <sha>` where the repository is, uploads the archive as a file and checks the hash on the host before it is unpacked; `scripts/deploy.sh` takes the hash, checks it again and builds the release from that archive, never from a directory copied from `incoming/`, and keeps the hash as `.release-archive-sha256`. A `systemctl restart` that fails, or after which the unit still runs the process it ran before, now rolls back and fails even when the old process answers `/healthz`. The gate on the host runs without `POS_BROWSER_TEST=required` (the host has no Chromium); the public repository's CI runs it as required.
- **The mass-delisting rule holds across a restart** (outside audit, 08.12). The first issuer read after a start is compared with the last list the archive recorded, so a restart is no longer a way for one bad read to drop most of a list and answer "not listed".
- **Smaller findings of the outside audits of 08.12.**
  - **A manifest found in the anchors directory is checked before it is stamped.** One no calendar has stamped must describe the day's files as they are on disk; one a calendar already stamped must be the very manifest that proof was made for. Anything else is not sent to a calendar.
  - **The public export takes a note for internal by its whole name.** A hand-over, hand-off or triage note, and a `-tz`, `-notes` or `-internal` file, in any folder and as `.md`, `.txt` or `.html`, needs a stub; public pages whose names end in `-agent` outside the docs root are left alone.
  - **The units that read past file modes cannot see the host's TLS and SSH keys** (`stp-impostors`, `stp-health`, `pos-backup`: `/etc/letsencrypt` and `/etc/ssh` hidden).
  - **No token stays in `.git/config` in the exam and guard-publish workflows.** The checkout keeps no credential; the exam's publish step alone is handed the job's token, for its push.
  - **`/api/impostors` for one chain whose list could not be checked answers 503** (no-store, a retry time), not a 200 with an error inside.
  - **`SECURITY.md` no longer names a package that is not in the repository, and the threat model no longer describes a Glama picture the site stopped showing.**
- **`@proofofstock/guard` 0.4.2: the issuer's own list decides the stock and the pointer** (two outside audits, 08.12). A broken-into answer could name one issuer-listed stock as another, call an issuer-listed contract a look-alike, or hand out any address as `use_instead`. The guard now keeps the symbol the issuer's own list gives each address it reads: a listed answer that names the address otherwise is `unknown`, a look-alike answer for an address the issuer lists is `unknown`, and `use_instead` is given only for a well-formed address of the issuer's form that the guard found on that list itself, for the stock the look-alike imitates (and the one asked for, when one was named), else `null`. A listed answer whose symbol is not in the shape of a ticker is refused, and text of the answer is never repeated in a reason. The AgentKit action asks the guard again about the pointer, as a buy, before offering it. `beforeBuy(null)` answers `invalid_input` instead of throwing. The buy example prints the guard's decision in codes and checked addresses only, and refuses a built swap whose calldata does not name the contract checked, the wallet and USDC.
- **The case archive goes through the same check as the look-alike lists** (outside audit, 08.12). A case closes only when the hourly collector writes its row, so for up to an hour after an issuer listed a contract, `/verify` and the passport carried `case.status: "open"` beside `in_registry: true`, and the landing's board, its open count, /history ("This is a look-alike, not the stock"), `/api/history/cases`, `/api/archive/at` for today and `address_on_date` called it a look-alike. A co-issuer's token (Ondo on Robinhood Chain) never closed at all, and with Ondo's list unread the passport called it "NOT an issuer token" that imitates one. Now one gate decides whether a look-alike claim about an address may be made now, and every one of those readers, the look-alike lists and the signal feed ask it: a case is served as open only while the chain's issuer list and every co-issuer list on it are fresh and none of them names the address. Otherwise the case says `listed_now` or `unchecked`, the counts give `open_withheld`, events carry `withheld`, and the passport with a co-issuer list unread says it cannot tell (`co_registries_unavailable`). The collector now reads the co-issuer lists too: a co-issuer's token opens no case, and its open case closes as `listed` with `listed_by`. A past day asked of `/api/archive/at` or `address_on_date` makes no look-alike claim either for an address an issuer's own list names now (the record is kept, the answer says why), and a collector run that could not read a co-issuer list opens no new case for a token that list had closed.
- **x402scan lists both paid routes** (owner, 08.12). x402scan's discovery test of proofofstock.com refused `/api/pass` ("Missing input schema": a paid route's input is the Bazaar schema's `input.queryParams` or `body`, and the pass, a GET that takes nothing, declared neither; it now declares an empty query) and could not reach `/api/history/series`, whose 402 nginx answered with a 502: the offer in `PAYMENT-REQUIRED` took the response headers past the 4 KB nginx reads from the app. The series' offer now carries the route's own reason without the pass terms and a shorter example, and a test holds its headers under 3.9 KB. `/openapi.json` names `x-payment-info.protocols` as `[{ "x402": {} }]`, the shape x402scan's schema reads, and describes the infrastructure for AI agents (issuer verification on Base and Robinhood Chain, simulate_buy, check_before_buy) with the server's own free rate, pass and price, plus an `x-guidance` line. The routes free under the rate limit stay declared free: x402scan lists only a route that answers a stranger with 402.
- **/now: the table fits its box** (owner, 08.12). On a desktop the last column was cut off on the right. Now one price column holds the on-chain price, when it was read and the issuer's price with its age under it; the exchange links stand one under another; look-alikes are a count badge with its words in the title; a list that is not loaded shows "n/a", never a zero. Under 760 px each row is a card with every value under its column name, and the head keeps its sort buttons. The look-alike table on `/token` shares the styles and keeps its shape.
- **The passport card in the terminal keeps its own size** (found 08.12, the same day it shipped). The picture page `/compare-card` was styled on `.card`, the class of the terminal's passport card, so every passport card took the picture's fixed 1200 by 675. The picture now has class names of its own (`.shot`), and a test and a lock refuse any rule of the picture on `.card`.
- **Operations hardening from the security audit of 08.12.**
  - **No Actions secret in the public repository.** The canary workflow no longer holds the alert bot's token: `stp-health` already alerts on its failed runs from the host. The MCP registry is no longer published from a workflow: `scripts/mcp-registry-publish.sh` runs on the owner's own machine, checks the publisher's pinned hash and reads the signing key from a local file (`deployment/PUBLISHING.md` §2). A test fails on any workflow that names a secret other than `GITHUB_TOKEN`.
  - **A deploy never switches to a release built from another commit with the same short sha.** `deploy.sh` names a release directory by 7 characters and reuses one already built; it now refuses one whose recorded full sha differs.
  - **Errors are not cached.** An error the app answers is `Cache-Control: no-store` unless its route says otherwise, and nginx's own JSON errors carry `no-store`, `nosniff`, a CSP that frames nothing, and HSTS on the HTTPS hosts.
  - **The alert bot's token as a systemd credential**, not an environment variable, for `stp-health` and `stp-alert@` (`/etc/pos/alert-telegram-token`, `deployment/ALERTS.md`). The `LoadCredential=` line is a host-only drop-in written after the file, never in the repository's units: on the host's systemd 255 a unit naming an absent credential file does not start, even with an empty `SetCredential=` fallback (host check, 09.12), so a host without the file runs the units as they are and reads the token from `alert.env`.
  - **The check that no runbook loads an env file with the shell** now also reads every shell script, systemd unit and workflow, and knows the other spellings of the same load: an export, env or eval of a command substitution that reads the file, xargs reading it, and a while-read loop that exports each line.
- **The badge, the token list and the look-alike lists are cached no longer than /verify** (security audit, 08.12). A badge said "Issuer-listed" for up to five minutes in a shared cache after the issuer took the token off, and a badge or the token list decided from the last good copy of a failed read was cached too. Now each is kept a minute at most, as /verify's answer, and not stored at all while its list is the last good copy of a failed read; `/denylist.json` and `/api/impostors` likewise, and `/api/impostors` with a chain it could not check is not stored.
- **The stdio MCP server and the passport CLI give the site's own answer** (security audit, 08.12). They read the issuer's list raw and built a passport from it, past the list locks (the issuer prefix, the factory), the refusal of an empty or shrunk list and the co-issuer lists, so an address with no issuer prefix came back `in_registry: true`. Every tool call is now sent to the site's own MCP server, and the CLI asks `/api/passport`; `STP_ORIGIN` names the site.
- **The kill switch reads Ondo's list and our look-alikes** (security audit, 08.12). It read only Coinbase's and Robinhood's lists, so our server calling a foreign address "listed by Ondo" never tripped it; it now reads Ondo's own list on Robinhood Chain and compares the Ondo `list_proof` our server answers with. And it never read a look-alike output: an address on our `/denylist.json` that an issuer lists, for 20 minutes or longer, now trips it. The worker is the owner's to deploy.
- **The mark is sharp on every frame** (owner, 08.12). While the intro on the main page ran, the shield looked pixelated and blurred: the disc a blocky octagon, the tick in steps, the plate soft, until the motion ended. Each part that animated its `opacity` or a transform was painted by the browser as a small picture of its own and stretched, under the shield's tilt and shadows. Now nothing in the mark animates either: the parts show and hide by `fill-opacity` and `stroke-opacity`, the beam moves by its `y`, the ring widens its stroke, so every frame is drawn from the vector at the screen's own resolution. The intro no longer hides the mark to draw it again: the mark stands from the first paint and the beam, the tick, the green edge and the ring pass over it, whenever the script arrives. The small marks beside a check and its answer are drawn the same way. With reduced motion the mark stands still, as before.
- **No "not the issuer's" while a list it is checked against cannot say** (post-deploy audit, 08.12). Two more paths of the kind fixed above. The page head and link preview of a contract read the flag file directly, so a new listing still awaiting its factory's confirmation, any flagged address while the issuer list was not fresh, and an Ondo token on Robinhood Chain got a title saying it is not the issuer's token; it now reads the same published list as the denylist. And with Ondo's list on Robinhood Chain unread or not fresh, the flags were checked against nothing, so Ondo's own tokens could go out as look-alikes: every look-alike list for that chain is now withheld until Ondo's list is read again (`/denylist.json` answers 503), and `/verify` makes no impostor claim for an address Ondo's list could name. A test pins that no other path reads the flag file around that check; mutation locks in `tests/locks/impostors-published-paths`, `impostors-co-list-stale` and `impostors-co-list-stale-verify`.
- **stp-health says every reason a pass payment is on the reconcile record** (post-deploy audit, 08.12). Two reasons the paid-pass module writes had no words, so their alerts said the outcome could not be read. For a payment whose transaction reverted while the payer's authorization is still valid the alert now says not to refund yet, since the USDC has not moved, and to check whether the authorization was used after it expires; a failure after broadcast with no hash says whether the USDC moved is not known. A test reads every reason from the pinned module when that copy is present, else from a list kept beside it; lock `tests/locks/payment-reconcile-why`.
- **A look-alike list never names a contract the issuer has listed since** (an outside security report, 08.12). The flag file is rebuilt by its own timer, so for up to a rebuild it could still name a contract the issuer had listed in the meantime: `/denylist.json`, `/api/impostors`, `recent_impostors`, the look-alike counts on /now and the agent test published it as not the issuer's own token while the passport said `in_registry: true`. Every one of them now reads the flags through one function that drops, at answer time, any address on the chain's fresh issuer list (and, for `/api/impostors` too now, any address another issuer lists on that chain). With the issuer list not read lately there is nothing to check against: `/denylist.json` answers 503, and `/api/impostors` and `recent_impostors` give no list for that chain, rather than an unchecked one. A mutation lock (`tests/locks/impostors-issuer-listed.mutations.json`) keeps every path on it.
- **Quotes in the docs' "On this page" list** showed as `&quot;`: a heading's text was escaped twice.
- **AI-traffic counts: review follow-ups to #628** (outside review, 18.12). AI referrals now count browser visitors
  only: a crawler or a program on a link tagged with utm_source is no longer a referral. A day from before the labels
  existed shows no number instead of zero. A crawler is named by the first token in its user agent, so
  "TelegramBot (like TwitterBot)" is telegrambot. A utm_source over 64 characters is "other" before any pattern reads
  it, and trailing slashes are cut without backtracking.
- Repeated unit failure/recovery cycles inside the reminder window stay in the journal after the first alert and recovery pair.
- Persistent site and Telegram service alerts recover in the health check while active; the site must also answer its API. A clean shutdown never resolves their failure alert. One-shot jobs resolve on successful completion.
- **A unit's alert is resolved by its next good run** (12.12). A failed unit was told, but never resolved, so a failure
  hours later came as "STILL (since the first one)". One-shot jobs now name
  `stp-alert@ok:<unit>` in `OnSuccess=`: a good run sends RESOLVED once when an alert is open, and nothing otherwise.
- **A deploy or an operator stopping a timer job is not a failure** (12.12). A run killed by SIGTERM (a stop or a
  restart) is said in the journal and not alerted; a timeout, a step past its own budget, the OOM killer and any other
  signal still alert.
- **Answer codes: no unqualified buy_ok, no do_not_buy for a name search, and a proxy 5xx after a payment says do not
  pay again** (answer-code audit, 14.12).
  - A listed token is `issuer_listed` / `buy_ok` only on a list read fresh (`coverage_verdict: "definite"`, which listed
    answers now carry too) and in the regular US session. Outside it, with the session unknown, or with no `market`
    block, it is the new `issuer_listed_off_hours` / `check_before_buy`. `/api/find` and `find_stock_token` now carry a
    `market` block.
  - A search that matches by brand, company name or ticker prefix with no exact ticker or ISIN is the new `name_match` /
    `check_before_buy`, never `not_listed` / `do_not_buy`. `not_listed` needs no match and a definite verdict.
  - `/api/find` across chains takes its code from each chain's own coverage (`coverage_by_chain`), instead of always
    `cannot_tell`.
  - A search reads what `/verify` reads: the chain's co-issuer lists are searched too (`co_issuer_matches`,
    `name_match`), and a miss is `not_listed` only when every one of them was read fresh. A look-alike on our list
    whose symbol is exactly the query makes the search `imitates` / `do_not_buy` (`impostor_matches`), unless a
    real listing has that exact ticker: an exact ticker on the issuer's list or on a co-issuer's list read fresh is
    answered as listed, with the look-alike named as a warning. An unread co-issuer list gates misses only.
  - An all-listed `verify_stock_tokens` batch is `issuer_listed` only when every listed result is; never by default.
  - An HTTP 402 is the new `payment_required` / `buy_pass`.
  - The proxy's own errors (400 to 504) carry `code` and `action`. A 5xx the proxy answers itself on a request with
    `X-PAYMENT` or `PAYMENT-SIGNATURE` is `payment_unknown` / `do_not_pay_again`, with the app's payment sentence.
  - MCP: a body's money prose outranks its own non-money code, so a body coded `unavailable` that says the payment's
    outcome is unknown reads as `payment_unknown`.
  - Docs: any failure of a request that carried a payment (a CDN's 520/524, a dropped connection, a timeout too)
    means do not pay again: resend the same header.
  - The nginx change needs installing on the host after deploy (`nginx -t && systemctl reload nginx`).
- **No false B20 "blind" alert right after a restart** (23.12). The health check called the B20 reader blind when it
  had not finished a cycle since the site started, even seconds after a deploy restart. A reader with no cycle yet now
  waits until the site has been up for the blind limit (20 minutes); a reader whose last cycle is old is told as before.
  `/api/status` gives `base.b20.uptime_s`, the seconds since the site started.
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
- **The badge is private: the CDN no longer keeps it for hours** (owner, 16.12; first seen by an outside audit, 07.12).
  `/badge.svg` reached browsers with the CDN's own `max-age` instead of the server's minute, so a delisted or flagged
  token could keep its old badge on other people's pages long after the change. The badge is now sent as
  `private, max-age=60` for every state with an answer, and `no-store` with none or on a stale list: the CDN neither
  caches nor rewrites a private response, so no dashboard setting is needed. nginx and the kill switch Worker pass the
  header on unchanged (tested), and the Worker's own 503 stays `no-store`.
  - The canary checks the badge as a browser gets it, for the known listed token and the known look-alike: private,
    and no longer than the server's time.
  - `deployment/CLOUDFLARE.md` says why the badge is private and how to check it. The badge table in the HTTP
    reference and the embed how-to now give the header the server sends.
- **Browser suites no longer lock a Windows account.** A headless Chrome or Edge on a fresh profile tried an empty
  Windows password, and Windows counted it as a wrong one. Every launch now turns the two features behind it off.
- Browser tests wait for a quiet interval after removing Chrome's profile, retrying cleanup when a helper recreates it after the parent exits.
- **The Buy chain on top of guard 0.5.0** (rebase, 09.12).
  - `agent-buy.mjs` holds a built swap to name the wallet it pays (`onBehalfOf` in limit mode), not the agent that
    sends it: held to the agent, every limit-mode buy would have been refused.
  - Guard `beforeBuy` with `failOpen` and a registry that cannot be read goes through the policy too: its stock lists
    and the human's approval above the threshold are never skipped (`beforeBuyMany` already did so).
- **The Buy skill and the guard, after the overnight audit** (09.12).
  - Guard `policyCheck` holds the dollar limits (`maxPerBuyUsd`, `maxPerDayUsd`) before the stock lists. With an allow
    list and no `claimedSymbol`, `beforeBuy` used to set the list refusal aside until the registry named the stock, and
    the dollar limits went with it: a buy far over the per-buy limit passed.
  - `spend.mjs`: the record of a partly bought basket is one line per basket and wallet (`buy-stock-token-basket/2`; the
    one-line format 1 is still read). Another basket's run no longer writes over it or lets it go, so a rerun of the
    first buys only the legs it had not bought. The basket's line is written before its first leg: a record that cannot
    be written refuses the basket with nothing bought.
  - A request whose amount is 0 or missing (what double quotes leave of `"buy $20 of NVDA"`, the shell reading `$2`) is
    refused by `buy.mjs` and `spend.mjs` with a hint to use single quotes. Every documented command uses single quotes.
- **The Buy skill's limit mode, after a pre-merge audit** (08.12).
  - `agent-wallet.mjs return` with no record of where the agent's USDC came from no longer falls back to the grant's
    wallet: it reads the USDC transfers into the agent on chain (about eight days back, newest first, until they cover
    what it holds) and returns only when all of them came from the grant's wallet; one other wallet is named, several
    or too few are refused (`mixed_sources`, `no_source`), nothing sent.
  - A built swap's minimum is held to the issuer's own price too, not only to the quote's minimum: at worst the
    premium asked over it, less the slippage (`navFloorOk`). Without the issuer's price nothing is handed on.
  - The dashboard keeps its approvals beside the rules, where `spend.mjs` keeps them under a policy, whatever its
    `--state-dir`.
  - SKILL.md says the day is per agent key while the rules are the user's; the guard's README says its day is kept in
    memory, per process, unless the caller passes `spentLast24hUsd`.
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
- **A deploy no longer pages the owner through the host canary** (17.12). `scripts/deploy.sh` leaves two markers in
  its base directory: `.deploying` while it runs, removed however it ends, and `.last-switch` each time `current`
  moves, a rollback included. Each holds "<unix seconds> <sha7>" and is written to a temporary file, then renamed. When
  a check still fails after its minute's retry, the host canary looks at the markers. If a deploy is running, or
  `current` moved within 3 minutes of the failed check, it asks once more 90 s later and alerts only if the check fails
  then too. A failure with no deploy near alerts as before.
- What a deploy explains is never dropped silently. It is logged as `SUPPRESSED`, kept in the state's `suppressed`
  list with the reason, and counted in `deploy_suppressed_total`. A second run in a row with a suppressed failure
  alerts anyway. A `.deploying` older than 20 minutes, one dated in the future, or a marker that can't be read never
  suppresses anything.
- `stp-canary.service` may take up to 15 minutes, for the extra wait and the third asking.
- **The outside canary's exam-chip check no longer goes red on its own free minute.** The chip hides when `api/exam` is
  refused, and by the time the check ran, the steps before it had spent the runner's free minute (HTTP 402), so the check
  failed on every run while the exam was fresh. A hidden chip with a 402 behind it is now waited out once (a minute) and
  the page opened again; a second refusal, or a hidden chip for any other reason, stays red and names the refused requests.
- **Public CI reliably green: four lock shards of 30 minutes, and a Chrome that fails to start no longer fails the run** (owner, 09.12).
  The lock job was cancelled by its 20 minute timeout when the suite grew, in the private workflow and in the public
  one that the export writes; both now run four shards with 30 minutes each, and `scripts/run-locks.test.mjs` checks both.
  - The Demo Agent's browser test retries the Chrome launch once and adds `--disable-dev-shm-usage`. If it still does
    not start and `CI` is set it prints `SKIP: chrome did not start in CI` and passes; outside CI it still fails.
    The logic is `apps/demo-browser-launch.mjs`, with a unit test using a fake launcher.
  - Three new locks hold the timeout, the shard count and the skip rule.
- **A no-op build script, so a catalogue that builds with its default steps succeeds.** `npm run build` does nothing and exits 0; the server needs no build.
- **The privacy lock names its check as the test now words it.** The mutation was caught all along; the lock looked for the check's old name.
- **A restart no longer leaves a co-issuer list unread** (deploy of 09.12). The site keeps the last good list of each
  chain and issuer (Dinari on Base, Ondo on Robinhood Chain) in its state directory (`STP_CO_ISSUERS_DIR`), written
  atomically after every good read, and loads it at start while it is still within the freshness window: `/verify`, the
  passport and `/denylist.json` answer at once instead of after Dinari's first read, and the list_proof says the
  `read_at` of the read that made it. A kept list follows every rule a list read now does: never fresh past its age, the
  base the next read's shrink check is measured against, and read again at once. A file whose records do not give its
  `registry_hash`, of another chain or issuer, or dated ahead of the clock is not loaded. `/api/status` adds
  `from_disk` and `uptime_s` to each co-issuer list.
- **stp-health waits out a co-issuer list's first read after a start.** "Has not been read since the site started" is
  told only once the site has been up for 20 minutes (one read and one retry); a list read once and gone stale is
  told as before.
- **The host's own Dinari node never confirms.** With `STP_DINARI_RPC_BASE` set, the second operator that confirms a
  Dinari list is always a public node (publicnode or base.org), never the host's node.
- **A pause the issuer does not publish is unknown, not "not paused"** (owner, 15.12). Ondo's list on Robinhood Chain
  and Dinari's factory on Base publish no pause state, yet their records said `paused: []`, which the passport and
  simulate_buy read as "nothing paused". Their records now say `paused: null`:
  - the passport gives `issuer.paused: null` and the note `pause_not_reported`, and the token page says the pause is
    unknown;
  - simulate_buy refuses such a token as `paused_unknown`, with no quote, and check_before_buy holds `simulated_buy`
    unknown;
  - the guard's agent-buy example stops on it as unknown instead of failing on the missing list, before any quote;
  - a list kept or a reading stored before this change, which still says `paused: []`, is read as unknown too;
  - the signals feed claims no `pause_changed` to or from an unknown pause;
  - the simulate_buy and check_before_buy descriptions say such a token is refused every time, not for now.
  Coinbase and Robinhood keep their pause state. A Coinbase record without `paused_features` is nothing paused, as
  Coinbase leaves out a field at its default. A field of the wrong type, or a Robinhood asset without a status, is
  unknown.
- **The chain issuer's factory no longer speaks for another issuer's token** (owner, 15.12). On a token Ondo's or
  Dinari's list names, `/verify`, MCP verify and the passport carry `issuer_factory: { applies: false, reason:
  "listed_by_other_issuer", ... }` instead of Robinhood's or Coinbase's `created: false` on a listed token.
- **Base's code reader carries by upgrade events again, as Robinhood Chain's does** (node budget, 16.12). Every
  Base cycle read every proxy slot. publicnode.com takes at most ten addresses in one `eth_getLogs` and refused the
  reader's groups of a hundred (pocket.network routes to backends that refuse them too), and that one refusal ended the events read before any other free node was asked. Each
  operator is now asked in the groups it takes (`OPERATOR_LOGS_ADDRESSES` in `scripts/stocks/rpc-operators.mjs`),
  in batches no larger than its own. When the cycle's node fails the events read, the next free node answers it, and a
  node of another operator still has to agree. A logs batch refused as too many requests (HTTP 429) is asked once more
  after a pause, instead of turning the whole cycle into a read of every slot. `/api/status` `code_reader.logs_failed_last` says why the last events
  read failed (`logs_behind`, `bad_answer`, `unconfirmed`, `nodes_disagree`, `node_error`), never in a node's words.
- **A restart of the site no longer reads every token's code again on the host's paid node** (node budget, 15.12).
  The code reader behind `code_fingerprint` kept its readings in memory only, so each restart (every deploy) read every
  proxy slot and every code again, and Base's free nodes refused that whole read in 200-call batches, which left it to
  the host's paid node. It now keeps each chain's reading, code hashes and beacons in its own state directory
  (`STP_CODE_DIR`, `/var/lib/stp-code` on the host, a new `StateDirectory` of stp-web) and carries on from them after a
  restart: an events read from the kept block, no code read again, a whole read only on its usual schedule. A file
  that is not whole and well formed is not used at all. A free node is now asked in small batches, paced, which the free
  nodes answer whole, so a whole read is done and confirmed by two of them before the paid node is asked.
- **stp-web's `[rpc-usage]` lines add up across restarts.** It wrote its node calls once an hour, so a restart lost the
  calls since its last line; it now writes them as one more line (`"window":"exit"`) when it stops.
  See [deployment/STATS.md](deployment/STATS.md).
- **A KyberSwap sell-back quote names the stock's own pools** (outside review of #548, 15.12): `stock_pool_ids` on the
  sell leg were the swaps touching the token bought (USDC), not the stock sold. The caller now names the stock.
- **A changelog fragment is exempt from the export's internal-name rule only when it has a fragment's shape**
  (outside review of #547, 15.12): an internally named file in `changelog.d/` must open with a section heading and
  hold only entries; any other internal file there stays refused.
- **/demo no longer asks the issuer's list from the page**: Coinbase's API sends no CORS headers, so the read could only
  fail, and the CSP said so in the console on every run that reached the quote. In a browser the buy example now takes
  the issuer's price as unavailable without asking, as it already did for Robinhood's lists.
- **The Demo Agent is run under its real CSP in a browser** (owner, 16.12): /demo could not check a single token,
  because the guard reads Base itself before it allows a buy (0.5.0) and the page's CSP did not let it reach Base's RPC
  (the CSP itself is fixed in #566). A browser test now runs the demo flow under the page's own headers, with the
  outside hosts answered by made-up data, and fails on any CSP violation, so a host the guard or the examples start
  calling cannot be missed again.
- **The /impostors table fits its box** (owner, 16.12): "Bought by" is two short lines (the wallets, then the likely
  real ones and their dollars, `$3.33M`), so the table fits at 1280 to 1920 px; where a row is ever wider, its box
  scrolls instead of cutting columns, and the page never scrolls sideways. A browser test checks 1000, 1280, 1440, 1840,
  1920 and 390 px, the header's links and buttons included.
- **The Demo Agent goes on when the market search is out** (17.12). The agent searches GeckoTerminal from the visitor's
  browser, and GeckoTerminal limits how often one address may ask. A limited answer carries no CORS header, so the
  browser cannot read it, and the agent stopped with "The market search could not be read". It now says the search did
  not answer, which is never taken for an empty market, and takes the original from Proof of Stock's issuer-listed
  search. The guard still checks it and the buy is still simulated. Only our own search being out stops it. The same
  holds for `examples/agent-search.mjs`: `searchFlow` marks the `candidates` step `unavailable`, and the pick says
  `market_search_unavailable`.
- **The browser canary tells a third party's limit from our own outage.** After the agent's fallback, the console's
  refusal of that one search is not counted as an error, and the passing line notes "third-party search limited, fell
  back to the issuer-listed search". Without the fallback it stays an error, and a refusal of Base's RPC never is
  forgiven. If the fallback stops too, the check is red.
- **`/api/find` says imitates for a symbol whose look-alike is older than the window** (audit of #611). The answer
  counts such copies in `impostor_matches_older` and never names their addresses; before, the symbol read as
  `not_listed`.
- **`/denylist.json` never reads as whole.** A chain whose `listed` is below the rows the file names gets no
  `left_out` and the file is withheld, instead of `left_out: 0`. A file with no chain, a negative count, or counts that
  do not add up is withheld too. `history` always names the window and says that absence is not clearance, the key's
  file included.
- `/impostors` treats a list time that is a string, years ahead, before 2026 or not a number as unknown, and says so.
- The docs say a chain's `bought` sum is one look-alike's when only one was bought, and that an older look-alike's
  `/impostors?token=` page stays indexed.
- **A restart waits for a payment being settled even when its client has gone away.** The stop used to wait on the
  request's connection; a client that left mid-settlement (nginx's 25 s read timeout, a dropped connection) let the
  process exit while the x402 settlement still ran. The settlement is now held by the drain itself, up to the same
  140 s cap (`apps/graceful-stop.mjs`, `settle`). Outside audit of the zero-drop restarts.
- **The public exam runs again** (owner, 16.12): from 15.12 Coinbase's list held more than one page of 500, and the
  exam read it as one page, so it could not tell the list from a cut one, refused it and published no report. The exam
  now reads Coinbase with the server's own reader (`readCoinbase`): every page, cursor by cursor, all or nothing, and a
  full last page with no cursor kept only when a read at a smaller page agrees. The report's format and
  `EXAM_VERSION` do not change: the list's hash is over the sorted addresses, whatever the pages.
- **The outside canary's list check** had the same one-page rule and failed from the same day; it now uses the same
  reader.
- **The public exam stays inside the free minute by design** (16.12): every call is paced by the units the site
  charges, against the free minute /api states (60 units when it does not say), and a 402 or 429 is waited out
  (Retry-After, else 60 s) and asked again, never scored as a site failure.
- **A held new listing refuses only itself in the exam**: the site refuses a whole batch for one held address, so the
  exam counts that address as the refusal and asks the rest again in batches of 10, which cost the same.
- **A run that got no answer for most of the set fails without a report**, so the last good report stays on the site
  and stp-health's `exam:failed` fires. The report gains `metrics.unasked` and `metrics.rate_refused`, and the site
  never counts an unasked token as passed.
- **The agent-buy example holds the built swap itself to the checked route** (self-audit, 10.12). Before it handed a
  KyberSwap build over, it checked the router, the fee lists and that the calldata named the token, the wallet and
  USDC somewhere; it never read what the swap spends or the least it accepts back, so a build with a minimum of 1 (any
  price) passed. `builtSwap` now reads the swap's own description from the calldata, and a build that is not USDC into
  the checked contract, for the wallet bought for, for exactly the dollars asked, with at least the checked route's
  amount at `SLIPPAGE_BPS` back, is refused and never handed over.
- **The export test plants a logos folder when the tree has none**, so the check that the export drops the logos means something in the public copy too.
- **The footer's Developers column reads straight** (owner, 22.12: "the footer looks crooked"). On a wide screen its
  ten links run in two halves. They now fill down the first half (Docs, Token list, MCP tools, Connect your agent,
  Widget), then down the second (API reference, Look-alike list, llms.txt, Badge, Agent test). Before, they filled row
  by row, so the reading order zig-zagged, and "Connect your agent", wrapping to two lines, left a hole beside it. The
  second half starts at the sixth link by a forced break, not where the browser's balancing puts it. The links are
  now listed in the order they read, so on a phone, where each column's links run on in a line, Developers reads in
  this new order too. `apps/landing-rhythm-browser.test.mjs` measures it at 1280, 1024 and 800,
  with its lock.
- **The deploy gate runs no browser suite on the host.** The host has Chrome since 17.12, for the host canary, and the
  gate's `npm test` began running the browser suites there, where the fonts and the user are not CI's. The gate now sets
  `POS_BROWSER_TEST=off`, and every browser suite says SKIP under it, whatever is installed. The browser suites still run
  as required in the public repository's CI, which every release passes first.
- **PosGuard after an adversarial review, before testnet** (owner, 12.12). Not deployed. Issuer reads get a fixed gas
  budget and only a one-word reply is read, so an issuer contract that burns gas or answers a huge reply reads as
  failed instead of taking the caller's gas. The Coinbase proof re-reads the derivation from Coinbase's factory on
  every check, not only at anchoring. An anchor whose proof no longer holds can be replaced; a failed anchor no longer
  hides Dinari's answer. `check(token, 0)` means a beat in this very block. An identity read that fails (a node without the B20 precompile, a reverting
  issuer factory) reads NOT_LISTED with IDENTITY_UNREADABLE: unknown, never a definite "not the issuer's". Halt events name the lease in force. A role
  proposal dies with the guardian that made it, and the proposed guardian cannot hold a pending role.
- The examples: the vault refuses a deposit that would mint zero shares, checks the asset's credit is exact, holds one
  lock over every entry and exit, refuses a receiver the issuer blocks (exits stay open), quotes previews during a
  halt and converts at full precision; the hook refuses native currency as the stock side.
- **Guard 0.7.2: a node a block behind is asked again, not read as a chain that could not say.** On Base and Robinhood
  Chain the guard reads the latest block, then makes its pause and sequencer calls at that block number. A public RPC is
  many nodes behind one address, so those calls can land on a node that has not seen the block yet. That node answers
  "block not found", and the guard turned it into `sequencer_unknown`, so the Demo Agent said "Could not check" for a
  listed token. The batch is now asked again after a short pause, three times at most. A revert is still an answer,
  never asked again, even when its message says "block not found".
- **The Demo Agent's trader view names the guard's reason code** when it does not allow a buy, so a refusal or a check
  that could not be made says why. The browser canary already reads that line.
- **Known limits, guard 0.7.2:** none new; those of 0.7.0 stand. A node that stays behind for all three asks still
  makes the decision unknown, never a buy.
- Framework examples give the journal file a single owner, the guarded buy action. Advisory checks keep no journal and still call the host's decision hook. The publication gate also tests the CLI, doctor and framework adapters.
- **`@proofofstock/guard`: the decision journal after the outside review of #518 (14.12).**
  - `createGuard` writes a rolled-forward or rebuilt head when it opens the journal, not at the next decision, so a
    journal verifies between `createGuard` and the first `beforeBuy`. A fresh journal is not touched; a guard opened
    early reads the head again when another guard on the same file has moved it, so it never forks the chain.
  - `verify-journal` accepts a head that is behind when every later line chains from it one by one, with a "head
    behind, rebuilt" note; a line cut or forked after it still fails.
  - A line without `code` fails as `bad_line` instead of crashing the command. A line dated at most 5 minutes before the
    one above it (`JOURNAL_CLOCK_STEP_MS`, a clock stepped back) is a warning, not `out_of_order`.
  - A head that says no line was written, over files that hold some, is rebuilt from the files: never a second record 0.
  - A last line cut mid-write no longer stops journaling for good: the guard sets it aside into `<path>.torn`, cuts the
    file back to its last whole line and goes on; `verify-journal` reports it as `torn_end` until then, and in a note
    after. A whole last line that lost its newline is given one. Either step runs only once the head and every whole
    line kept are shown to be the guard's own chain: for a torn line, at least one whole line, ending at exactly the line
    the head names; for a missing newline, the head naming that line or one it chains from. A torn line under a head
    naming it or a later record, or a journal cut inside its only line, is refused, not set aside, across restarts. One
    case is recovered: the very first record cut mid-write, with nothing chained yet (no whole line, no head or one with
    `last: null`, a fragment that starts like a guard record), goes to `<path>.torn` and the journal starts at record 0.
  - On rotation the head, with the start retention moved, is written before the first line of the new file, so a stop
    during that append leaves a torn line the guard sets aside, never a journal refusing every write for good. After
    `keep: 0` dropped every file, that first line is set aside too and the chain goes on from the head's last line, and
    an empty journal under such a head verifies. The guard sets a line its own append tore aside at its next record,
    not only at the next start.
- **Guard 0.6.6, open items from the threat model (12.12).** A listed answer that also carries a delisting time already
  passed, or one that cannot be read, is refused (`reason_code: 'delisted'`), whatever `failOpen` says; the server sends
  a delisting time only for an address it does not list, so this is a second line. Both stock lists match the stock
  a token is, decided by case, never guessed (`underlyingOf`, outside review): the answer's `underlying_symbol` when it
  gives one; else, from an issuer that writes the c suffix (`SUFFIX_C_ISSUERS`, Coinbase), its symbol without a
  lower-case c after an upper-case ticker (`NVDAc` is NVDA, `BAc` is BA); else the symbol in upper case (`BAC` is BAC
  from anyone, `NVDAC` is NVDAC). A list entry is kept in upper case, and one written exactly as a ticker plus a
  lower-case c is that ticker; an upper-case C is never stripped. So `BA` never denies BAC, `BAC` never denies
  Coinbase's `BAc`, and `NVDA` denies Coinbase's `NVDAc` and Robinhood's `NVDA`. A deny also fails closed on an
  upper-case ticker plus a lower-case c from any issuer, named or not, as the ticker without the c (`NVDA` denies
  Robinhood's `NVDAc`), unless the answer names the underlying; an allow is never widened, and an upper-case C is
  never stripped. This replaces the 08.12 reading, which made a deny of `NVDAC` also deny NVDA. Two allow lists with nothing in common keep allowing nothing (pinned by
  tests).
- **`@proofofstock/guard` 0.6.3: fixes from an outside adversarial review (12.12).**
  - **An allow counts against the day unless it is released.** A hold nobody records or releases now lasts the whole
    day (`POLICY_HOLD_MS` = 24 hours), not ten minutes: a buy that went through and was never recorded is still
    counted, so a forgotten `recordBuy` over-restricts and never under-restricts.
  - `recordBuy` counts a time earlier than now as now (an `at` in seconds no longer drops the buy from the day), and
    with `hold` counts the larger of `usd` and the dollars held.
  - `failOpen` never buys, on Base, an address without the issuer's address form, nor through a rate limit (`429`).
  - The age of the issuer list is read on the guard's own clock (`now`); an age that is negative or not a number is
    not fresh.
  - Every read asks for no HTTP cache and follows no redirect (`FETCH_FRESH`).
  - `CONTRADICTED` is read-only; a policy's fields and lists are read once, so the limit kept is the one validated;
    a claimed symbol is repeated into a reason only in ticker form.
  - The AgentKit action takes `usd`, and requires it when the guard has a policy; the "Use instead" check asks about
    the same dollars and holds none; an ALLOW names its hold, and the action exposes its `guard` for `recordBuy`.
- **`@proofofstock/guard` 0.6.1: an allowed buy holds its dollars against the day at once** (self-audit, 10.12). With a
  spending policy, `beforeBuy` counted only what `recordBuy` had been told, so buys asked in parallel (or one after
  another before the first was recorded) each saw the whole day free and were all allowed. Now an allow takes a hold
  on its `usd` before anything is awaited, and carries it as `hold_id`; `recordBuy({ usd, hold })` turns the hold
  into the record (without `hold`, the oldest hold of the same dollars), `releaseBuy(decision)` gives the dollars
  back, and a hold nobody settles ends after `POLICY_HOLD_MS`. `beforeBuyMany` holds each allowed buy the same way,
  so two batches in flight share one day too.
  An allow is never handed out on a hold that ran out while it was decided (an approval slower than the hold): it is
  taken again only if the day still has room, otherwise the buy is refused, `max_per_day`; a live hold runs from the
  allow. `recordBuy` with `hold` touches that hold only.
- **A log time of 0 is unknown, not 1970** (11.12). Robinhood Chain's public node gives 0 for a log's block time; the
  buyers step now asks the block for its time instead of taking 0.
- **The Base look-alike list is written at every run** (12.12). The symbol sweep ran before the list in the same step,
  and at the runs where GeckoTerminal was due it took the whole step, so the list checked nothing and was not written.
  Both sweeps now end a fixed time before the checking must stop; what a sweep did not ask, its cursor keeps for the
  next run, and a GeckoTerminal turn that asked nothing stays due.
- **A `check_before_buy` body over its cap is a 413, and an impossible day on `/api/history/registry` a 400**
  (self-audit, 10.12). A POST to `/api/check_before_buy` past its body cap answered 500 and counted an alerting fault:
  the refusal's rate gate read the client's address from the socket of a request the body reader had already closed.
  The address is now kept when the request arrives. And a `date` in the YYYY-MM-DD shape that no calendar has
  (`2026-13-45`) threw instead of being refused. In production nginx caps that body first, so the 500 was reachable
  only behind it.
- **The impostor list's state is said as it is.** `/record` and `/history` said "filling" whenever the list did not
  answer; they now say filling only while decimals are being read, and otherwise that the window has no entry, that a
  flag list could not be checked, or that the list is withheld. `/api/history` carries the state, and the 404 body says
  `state` and where to go instead (`/denylist.json`); so does the list's line in llms.txt.
- **A decimals filler that cannot reach the chain is alerted on.** Its file keeps the last run that reached the chain and
  the last error; `/api/status` carries them per chain (`impostor_decimals`), and stp-health alerts when look-alikes wait
  for decimals and no run has reached the chain for three hours.
- **A look-alike read in place of a pruned one enters the list at once:** the list's cache key is its content, each
  address with its decimals, no longer the number of decimals known.
- The filler writes through a temporary file of its own, so a backfill by hand and the hourly run never rename each
  other's half-written file; `/denylist.json` and the links to it share one predicate.
- **`/tokenlist-impostors.json` can name the look-alikes again.** A token list entry needs its decimals, and they came
  only from the pool book, where a look-alike with no pool is never found. `decimals()` is now read from the chain with
  `symbol()` and `name()` when a case opens and kept with it (`text_evidence.decimals`, schema `stock-case`), and the
  hourly list run fills the rest of the 14-day window, a bounded number per run (`scripts/stocks/impostor-decimals.mjs`,
  also a one-off command for the backfill).
- **`/record` and `/history` never link a list that does not answer.** While the impostor list has no entry it can
  serve they say "Impostor token list: filling" and link `/denylist.json`; `/tokenlist.json` is linked only while it is
  served. A test fetches every link in `/record`'s content and requires a 200.
- **`new_last_7_days` no longer counts a look-alike dated ahead of the answer.**
- **The weekly Impostor Report digest fails closed** (outside review, 22.12):
  - "N+ likely real buyers" is said only when every chain read says its likely real buyers are distinct
    wallets. While a look-alike is read again, the site sums them per look-alike, so the issue says neither that
    count nor the dollars beside it.
  - A missing distinct flag means "not distinct", never yes.
  - The count is `published`, the number the page shows, and the build stops when the page and the API disagree.
  - `--date` names only today's UTC day. Another day needs `--force`, the issue is marked forced, and it is never the
    base of the next "since". A day that is no day (Feb 30) is refused.
  - No "since" line while a purchase history is still being read back, in either issue, or from a later issue.
  - The buyers' counts are judged by their own time. A list or count over six hours old is not used, where it was
    two days. A count with no time is said as such.
  - The post and the card say the time of the oldest data ("as of").
  - A count that is not a whole number from 0, a week larger than the list, negative dollars or more likely real
    buyers than buyers refuse the build. So does a post still over 280 characters with nothing left to drop.
  - The week is "flagged this week", as the page says: `new_last_7_days` from every chain read, or no issue. The old
    7-day window is no longer read.
  - Lower bounds ("8,700+", "$3.4M+") keep two significant figures, rounded down, so they still hold when a few buyers are
    reclassified that day. Billions are written as B. The dollars kept in the summary are a floor too.
  - Only the chains the digest knows are counted. The most copied are listed once each. The card names the chains
    and draws no "n/a" tile. The summary records the origin and the build time.
- **The contract test covers every field the digest reads**: the `bought` figures and flags, the "fewer than 3" shape,
  a chain's error, and the page's share text. A new test runs the command against a local server: errors, cut or HTML
  answers, a time-out, a chain not read and `--date`.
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
- **`/denylist.json` is named as the fallback only while it answers.** Every refusal of `/tokenlist-impostors.json`
  says `state` and `instead`, null in the 503 where `/denylist.json` is down too; `/api/history`'s
  `instead_while_not_served` is the same, a full URL or null; llms.txt says so.
- **One count for "filling" and the alert.** The pages' "filling" and stp-health's `impostor-decimals` alert both come
  from `decimalsGap` (scripts/stocks/impostor-decimals.mjs): look-alikes with no decimals from any source, still to
  read or given up on. A new state, "stalled", says when only given-up look-alikes are missing, and stp-health alerts on
  any given-up one at once. `/api/status` publishes a fixed text for the filler's error, the node's own text only in the
  log.
- The impostor list's cache key also holds each entry's symbol, name and genuine contract, so a correction shows at
  once; the filler keeps a concurrent writer's reads and removes a dead writer's tmp file.
- **/impostors fits a laptop's screen in the site's own fonts.** The layout test served the fonts by file name without
  their folder, so they never loaded, and each machine measured its own fallback font. Windows passed while Linux CI
  failed, and the real layout went unmeasured. With the fonts loaded:
  - On a desktop, the look-alike's address now sits under its symbol instead of beside it, so the table fits its box at
    1280 px.
  - "Copies" stays on one line.
  - The table's scroll box contains the visually hidden labels inside the table, which had widened the page at
    1000 px.
  - The test now checks that the page is measured in its own fonts.
- **A peg-quotes test no longer fails between 00:00 and 00:05 UTC.** It read the wall clock, and a run stamped five
  minutes earlier fell on the day before. It now uses a fixed clock.
- **A request its query alone refuses is answered before the rate limit, and is never priced** (23.12). No address,
  an unknown chain or a malformed address on `/verify`; an unknown chain, a malformed ticker, or both address and
  ticker on `/api/passport` (a malformed address there is still metered, after the issuer list's own state); an unknown
  chain on `/api/find`, `/api/overview`, `/api/impostors`, `/api/history/cases` and `/api/history/registry`; an unknown
  chain or a malformed `token` on `/api/history/pools`; an unknown chain or a malformed address on `/api/archive/at`:
  each used to reach the limit first. A partner key was charged for it, a pass counted it, and a client past its free minute was shown the 402 and could buy a pass with the
  payment it sent, all for an answer that could only be a 400. Now it is the same 400, in the same words, first.
  Without a key or a pass it still uses its units of the free minute, as before.
- **A key sent and refused is never sold a pass** (review of the change above, 22.12). A 30-day key without its
  session, an expired session, or a revoked, expired, frozen or unknown key gets its own 401 or 403 with the reason and
  `key_status` on the big batch, on History and on `/api/pass`, before any 402: no pass is offered, and no payment taken, for a key
  every later request would refuse too.
- The lab's label-sanitization regression test checks bare domains as well as scheme links, keeping its mutation lock effective when the shared label formatter also strips links.
- **The old-anchors lock expects a check that still exists** (17.12). Since How it works came back, `#how` is a
  section again, not a stub. The lock's "#pay sent to a page that does not exist" mutation still waited for the old
  "#how is a stub" line, so CI's locks job went red even though the mutation was caught. It now expects the check
  that the moved pages exist under `docs/`.
- **Lock shards fit their 30 minutes again** (17.12). The locks had grown to about 160 minutes of work, so six shards
  of about 27 minutes were cut off at the limit. The weights are regenerated from the latest lock job logs, and CI
  (here and in the public copy) runs ten shards of about 16 minutes. A new check holds the plan: the largest shard, by
  the measured weights, must fit the limit with room for a lock taking 1.7 times as long on a busy host.
- **The $100 block plays on a phone read at a reading pace** (16.12, owner: on the phone there was no animation). It
  had to show 40% of itself within 1.5 s of coming close below the screen. A tall block on a phone, read slowly, never
  got there in time, so it stood without playing. It now plays once 120 px of it or its share shows, whichever comes
  first. Coming close only holds it unseen; the 1.5 s wait is counted while some of it shows, from its first pixel
  and again from each scroll after. So a reader who keeps scrolling, at any pace, sees it play, and one who stops with
  it part-way in sees it stand as written. One the reader jumps past stands at once. Every other rule is unchanged:
  nothing is held for reduced motion, a program, a printed page, or a page opened scrolled or at a link. A browser
  test scrolls a 375 px phone past it at two reading paces and checks that it plays at both.
- **The $100 example no longer counts its figures up** (outside review, 23.12). A reader who caught the count mid-way
  saw the dollars back well under the answer's figure, a loss that was never there. Each figure is now the answer's
  own text from the first frame it is seen; the steps still come in, and a figure a fresh answer changes is lit for a
  moment, never ticked through values the answer did not give.
- **The $100 example's dry run slot links to /demo**, where a dry run of the same kind is shown; the example itself
  still asks without a wallet.
- **One word for other tools in public copy** (owner rule): the comparison column is "Typical token scanner", and the agent
  count's definition, the agent-test page and two docs pages say scanner or verify script.
- **The connect box no longer cuts lines or scrolls sideways**, from 320 px to 1920 px: every line wraps, each URL
  stands on its own line, mcp.json is spread over lines, and the copy buttons still copy the full text (one line for the
  Claude Code command, the URL alone for Claude and ChatGPT, valid JSON).
- **Nothing on the landing or the docs is wider than the screen** at 320, 375, 768, 1280 or 1920 px: the docs'
  category cards and long addresses in inline code wrap instead of widening the page. A headless-browser test
  (`apps/layout-overflow-browser.test.mjs`) checks every width.
- **The Coinbase list is never silently cut at a page.** The reader already followed `next_page_token`; a page that
  comes back full with no cursor is now read again at a smaller page, cursor by cursor, and kept only when both reads
  agree, else the read fails (`list_may_be_cut`) and the last good list stays. The one-line hash command fails on a
  full page or a next page instead of hashing part of the list, and is offered only for a list under one page.
- **Landing layout:** "Ask it from your agent" starts beside its connect box instead of below a gap; the identity
  check in "One question, two kinds of answer" answers the same rows as the simulation (marking what it leaves out)
  and stays beside it on wide screens; the How it works diagram no longer draws a ring at the box's edge beside the
  answer's dot, and its label reads "Price vs the issuer's price"; look-alike rows show the contract's short address,
  so two contracts with one name no longer read as a duplicate.
- The daily live answer check no longer raises cbb_summary_not_its_decision for the market-session note before a check-before-buy decision outside regular hours. Conflicting or malformed decision leads are still detected.
- **MCP `verify_stock_tokens` says CANNOT TELL for an address another issuer's unread list may name** (outside review
  of #457, 10.12). With Dinari's list on Base never read, a real dShare was answered "0 of 1 addresses are
  issuer-listed ... not in the Coinbase registry". Such an address is now said first, as "CANNOT TELL for N of M",
  naming the unread list, the same as `stock_passport` already said it. It is never counted among the addresses
  that are not in the registry. The JSON fields are unchanged.
- **Lock gaps closed** (outside review of #457):
  - "Never read" is run both ways: a first read that has not come back, and a reader that has failed since the start.
    Each covers /verify by address and in a batch, the JSON passport, both MCP tools and the ticker page.
  - `STP_NODE_ANSWERS_PER_MIN` has one check and one mutation per bound (whole number, at least 1, at most the most).
  - A check that the site itself refuses a bad value when it is built.
- **The issuer mirror and the look-alike buyers ask each node only for a log range it serves** (10.12). Both now hold a
  window to what the node's operator takes (`OPERATOR_LOGS_SPAN`, the same table as the pool sweep's), node by node.
  The keyed dRPC node is asked for Robinhood Chain logs 100,000 blocks at a time, while the chain's own public node
  keeps 10,000,000, so a look-alike read from genesis still costs a few calls. `STP_LOGS_RANGE_<CHAIN>` still applies
  to the host's own node only and never widens it past its operator.
- **A node that refuses a log range as too wide halves the window, also with HTTP 500.** dRPC's "range over N blocks
  is not supported" (code 22) is read as "too large" by the buyers' client, even on an HTTP error, and by each of the
  mirror's three scans (forward, reconcile, rescan). The window is halved, and each scan moves its cursor only as far
  as it read. Any other error answer fails as before. A node's words are kept with every URL redacted.
- **Lock gaps closed** (outside review of #457): the buyers' starting span for the host's own node, and the narrowing of a wide window that node fails, each have a
  whole-run case that counts the own node's wide calls (outside review of #457).
- **The Base factory mirror no longer stores a token's name length as its decimals** (coordinator, 19.12). Coinbase's
  creation event has four head words (the name's offset, the symbol's offset, an address, the B20 salt) and carries no
  decimals; the decoder read the fifth word, the name's length. It now records `decimals: null`, as on Robinhood Chain,
  and records written before are read without it and rewritten at the next scan. No answer served the mirror's
  decimals. The test holds one creation exactly as Base logged it.
- Locks for the reserve: the anonymous share, the paid caller's whole cap, a claim never counted as paid, the bounds,
  the default, no reserve without a pass sold, the busy line over HTTP and MCP, and the site's wiring of the pass and of partner keys on every route.
- Locks for the above, for an empty Dinari read and the cap on its counts, for a co-issuer list never read (address,
  JSON API, MCP, and the ticker page's Retry-After), and for the stp-impostors step budgets staying under its
  TimeoutStartSec and under the hour. Two finds of the Dinari reader's lock, stale since the host's node stopped confirming, now apply.
- Paid-pass uncertainty carries payment_unknown through HTTP and MCP, including replies returned by the private module. Each response has a server request id for support; no uncertain settlement asks an agent to sign another payment.
- The code fingerprint reader and the look-alike buyers' reader ask again, at most three times in all, when a node
  answers "block not found" for the block they pinned. This is the same bounded retry the recorder has.
- **A Uniswap v4 route is recognised by the drained-pool rule.** The quoter names a v4 pool by its pool id alone
  (`route.pool_ids`, no `route.pool`); that shape was read as a route whose pools are not named, so every v4 quote
  left the rule unknown. It is now matched by its id.
- **The Robinhood Chain pool sweep asks each node only for a range it serves** (hotfix of 10.12). The sweep's
  `eth_getLogs` window is held to what the operator behind the node takes (dRPC: 100,000 blocks on Robinhood Chain;
  `OPERATOR_LOGS_SPAN` in `rpc-operators.mjs`), and on the host's own node of another operator to
  `STP_LOGS_RANGE_<CHAIN>`, the same as the look-alike buyers. Since the keyed dRPC node became the host's
  Robinhood node, every sweep had been refused with HTTP 500.
- **A node that refuses a range with an error answer halves the window.** An HTTP error whose body is a JSON-RPC
  error ("range over N blocks is not supported", dRPC code 22) is read as "too large", like a 413 or "limit
  exceeded", and the window is halved. Any other 500 still fails the run as before. A node's words, in an HTTP error
  or in an HTTP 200 error answer, go into the error as text with every URL in them redacted (a keyed URL carries its
  key).
- **The hero agent card no longer overflows** (owner, 09.12, a screenshot of prod at 1600px). The call line ran past the card's right border. The shown address is shorter ("0xb2…108c"), every line of the card is held to 34 characters by a test, and a longer one is cut with an ellipsis inside the card rather than drawn outside it.
- The docs (HTTP reference and the MCP tools page) say the five-wallets-a-day cap is being phased in before they say
  what it refuses.
- The rule-modes switch now says what to change in the docs when the daily cap is switched on, and a test fails if the
  default or a host file enforces it while the docs still say it is being phased in, a systemd unit's Environment= line included.
- **The calculator priced wallet scans past the node's ceiling as if a pass served them all** (an outside test). The
  demand is now shown whole, and the answer says how many of the scans a minute can run and offers no price.
- On /scan the phone bar kept an empty column for the scan entry, so the tabs could scroll; they now take the whole row.
- The calculator's "with a wallet" toggle is grouped with the simulated buy and always shown beside it, live only when
  that choice is picked, so it never reads as the wallet scan's option. The one-chain scan ceiling reads "up to". The
  FAQ calls the 30-day key one shared limit only while the key is sold.
- **/pricing says the 30-day key is on sale when it is.** It said "planned, not on sale yet" after the sale opened; it now follows the sale's state and links where to buy.
- **A pass is never sold where it buys nothing.** While a time-limited raise of the free minute reaches the pass's
  rate, the limit and `GET /api/pass` answer a plain 429 with no pass offer and take no payment, and a live pass is
  never held below the free minute. Meanwhile /pricing says no pass is sold for its rate while History and batch checks
  over the free size still come with one, a busy answer offers no pass, `/openapi.json` lists no `/api/pass` and
  promises no 402, and `/llms.txt` names no pass to buy. `/llms.txt` and `/openapi.json` say the free minute as the limiter runs it, and the MCP batch tool and
  `/openapi.json` take the addresses a unit from the same constant as the server.
- **The privacy test of a partner key's record checks the whole secret.** It cut the key at its last underscore, and a secret can hold one, so a short tail sometimes matched the record by chance and the test failed at random.
- **/privacy names the AI-traffic labels, and /terms links BACKUP.md where it exists** (review of #628 and #636,
  19.12). /privacy's "What we count" now says what #628 added: a link's `utm_source` is kept as a label from a fixed
  list (or as `other`), never the rest of the link, and a crawler is kept by its published name, never its full browser
  string. `docs/legal.md` linked to `deployment/BACKUP.md` by a path the site does not serve, so the link returned 404
  from /terms and from the docs page. It now points to the file in the public repository.
- **/privacy no longer says every page connects only to this site** (outside review of #630, 18.12). The Demo Agent
  works as an agent would: the reader's browser asks GeckoTerminal, KyberSwap and Base's public node directly. The page
  now names the three, and says they see the reader's IP address.
- **/privacy names the service's own log** (host read, 18.12): the host's system journal, kept until it is rotated out
  by size, with no fixed number of days. A test holds that no log call of ours writes a request's link, headers or
  body. The paid pass's ledger, which lives in a host-only module, is no longer described.
- **/widget no longer promises a page's URL never reaches us**: the frame is asked for with no Referer, and the
  script tag sends none only with `referrerpolicy="no-referrer"`, as the how-to says. The error log's line is named
  in full on the how-to, /widget and Legal: the reader's IP address, the host and the Referer too.
- **The public copy carries the denylist decisions log** (15.12). The export writes a plain `.gitignore` for the public
  repository, and its `*.jsonl` pattern kept `denylist/decisions.jsonl` out of the public commit, while the tests there
  read it. The public `.gitignore` now keeps it, and a release's archive hash (`/.release-*`) is ignored there as here.
  The export's test makes a real export and checks that every file of the tree is in the public commit.
- **The text hygiene test runs in the public copy.** Its release check planted the paid-pass module as an ignored host
  file, which only this repository's `.gitignore` names; the public copy plants one its own `.gitignore` ignores. Here
  the module must still be ignored.
- **A browser test waits for the browser and starts it again.** The signing-page test read `DevToolsActivePort` after
  10 s and failed with a bare ENOENT on a busy CI runner. It now waits up to 30 s while the browser runs, and starts a
  fresh one up to twice more; a browser that never comes up still fails the run, with the reason.
- **Locks that no longer guarded their rule, re-aimed.** The issuer rule on Robinhood
  Chain and the paid `/mcp` order are pinned by their own refusal codes and a stand-in pass module, so they hold in a
  checkout without the host's module; Dinari's missing pause is checked on the reader's records; the listing-hold,
  code-filter, ticker and node-list locks point at the code paths their tests now take. A random visitor id no longer
  fails the analytics check by chance.
- **The public copy's mutation locks hold there too** (owner, 09.12: the public README's CI badge was red). Seven locks
  let a mutation through in the exported tree or on a hosted Linux runner, and two shards ran out of time before they
  reached the rest.
  - The export's own test no longer skips in the public copy, which has no deny list: its clone gets a deny list of the
    test's synthetic marker alone, so the internal-names lock has something to go red on.
  - The CI-shards lock names "this repository's CI" and looks for text both workflows carry, so it holds in the private
    tree and in the exported one.
  - Three locks had gone stale against later changes and are aimed again: the guard's batch is held to the chain at the
    line that does it now; the issuer-symbol check is shown by an answer that claims no stock (with one claimed, the
    claimed-symbol check refuses it first); an undecodable pause is broken at both places that refuse it.
  - The B20 reader's retry and deadline checks fail a token read, not the oracles' batch beside it, whose failure the
    cycle forgives; the deadline lands on the last token batch, counted on a good cycle first.
  - The buy skill's agent-lock check holds on a case-sensitive disk: every lock name must be lower case, not only one.
  - A mutation run tells the lock which line it must print, and the buy page's browser test stops once that line is
    printed instead of running every scene of a broken page to its time limit.
  - A failed lock in `npm run locks` now names the mutation that got through, not only how many did.
  - Fourteen mutations left aimed at lines that #451 and #453 had moved are aimed again, and pool-sweep's equal-share
    mutation is held to the check that sees it now that every step of the unit has its own budget.
  - `scripts/run-locks.test.mjs` now checks that every mutation's `find` still occurs in its target, so a pull request
    that moves a locked line without its lock fails its own test job in seconds, before the lock shards ever run.
  - Both CI files are held to `fail-fast: false` on the lock matrix, by a check and a lock.
- **A rate-limited node no longer costs a user's venue check** (owner, 09.12). simulate_buy and the guard read a
  venue's issuer rules at the head on both RPCs of the B20 pair, and the first of the pair is a keyless gateway that
  answers 429 to a burst: one 429 made the line `venue_unchecked`. Now the third RPC stands in for a pair RPC that gave
  no answer, and the read is made again at one head on the one that answered and the third. A node that said 429 rests
  for a minute: the next user read and the next B20 cycle do not ask it while the third can stand in. The rule stays:
  the third never outvotes. Two RPCs that answered and disagree are still `unknown`, both of the pair silent is still
  `unknown`, and a third run by the operator of one of the pair stands in for nobody.
  - The B20 cycle is paced: past a small burst, its batch reads on one RPC start a quarter of a second apart, so a
    long cycle stays under a public node's limit.
  - The paying-wallets scan on /stats waits for a 429 (the wait doubling, three times at most) and slows its own pace
    for the rest of that scan; a 429 is never taken for a block range too wide.
  - Who bought the look-alikes (hourly, stp-impostors) waits for a node's 429 on the same node before going to the
    next one. A node that says 403 (publicnode, to a heavy eth_getLogs) is taken as a node that does not serve logs:
    it is not asked again that run, and its 403 is never given as the reason a read failed.
  - Every step of the hourly stp-impostors run (each chain's list, then its buyers) has its own budget, and the budgets
    sum to less than the unit's timeout. Before this, a slow Robinhood list used up the time of the step after it and
    systemd killed that step. A step that is cut fails the unit (the alert) and never skips the steps after it.
- **Wallet scan: `complete` and `wallet_verdict` follow one rule.** The API and MCP answer's `complete` had its own
  rule: it looked at the total unread count only. It could say `true` beside `incomplete` for a chain with tokens left
  unread, and beside `lookalike` for a summary missing a count. Both now come from `scanIsWhole` in
  `apps/stocks-wallet-scan.mjs`. A scan is whole when every count is present and something was read, every chain asked
  was read in full, and no token was left unread, in the total or on any chain. A look-alike found in a scan read in
  part still says `lookalike`, and is not `complete`. From outside review of #664.
- **/scan: an error no longer scrolls the page, and a refusal is not called a connection problem** (owner, 18.12).
  Pressing Scan used to scroll down to the scan before anything came back. The page now moves only to show results, and
  only when they are off screen. A 403, 404 or 405 from our own route says "The scan is not available right now; try
  again later". "Could not reach the server" is kept for a request that got no answer.
- **The logo refresh's exit code is held, and Ondo's list is read from Dropbox only** (outside review of #686, 20.12).
  `node scripts/stocks/fetch-logos.mjs` is now tested as a command: it exits 1 when an image failed for any reason
  but the issuer's own 404, and 0 otherwise. A new `--dir <folder>` writes somewhere other than the site's folder.
  Ondo's CSV link is followed only to Dropbox's own hosts, and its body is capped as it streams.
- **The logo refresh never loses a good logo to a bad fetch** (outside review of #681, 20.12). In
  `scripts/stocks/fetch-logos.mjs`, an image that fails this time now keeps the file it had, and a file is removed only
  when its share is on no issuer's list any more. The command exits 1 when an image failed for any reason other than
  the issuer's own 404, so a run cut short by a busy host is run again rather than committed. Image bodies are counted
  as they stream and cancelled past the cap.
- **/scan: a logo on a card whose issuer list gave no company name** takes the ticker as its alt text; now tested.
- **/api/scan and the MCP `scan_wallet` answer: a chain is scanned only when read in full** (outside review of #654,
  18.12). The terminal had this rule; the API and MCP verdict still took a chain with no error as scanned, whatever it
  read. One predicate, `chainReadInFull` in `apps/stocks-wallet-scan.mjs`, now decides it for the API and the MCP tool,
  and /scan and the terminal carry a copy held to the same cases. A chain counts only with no error, counts that are
  numbers, something read, and read plus unread equal to what it set out to read. Each chain in the summary now says
  what it set out to read (`targets`).
- The verdict also asks every chain a `chain` line announced, not only the summary's own, and a token unread on any
  chain, not only the summary's total.
- A look-alike found is said first, whatever else could not be read: "could not scan" never hides a hit.
- "Nothing was read" is said only when the total read is none. A summary that read some and came back incomplete says so.
- **Token pages** (outside review, 18.12): when a listing is held with no verdict, the answer to "Are there tokens not
  authorized by the issuer?" no longer says "none is authorized" about the look-alikes it counts. Before, that
  safeguard applied only when nothing was flagged.
- **stp-health** (outside review, 18.12): if the site is up but `/api/status/sitemap` does not answer, or answers in a
  shape the check does not read, stp-health now raises `stale:sitemap-status` in the daily message. Before, the check
  went quiet in that case.
- **Sitemap dates** (outside review, 18.12): if dating a ticker page fails, that page still gets no lastmod, but the
  failure is no longer silent. Each build logs how many pages were left undated, with the error's class.
  `/api/status/sitemap` serves that count, and stp-health puts `stale:sitemap-dates` in the daily message when more
  than three pages are undated.
- **The web server's logs rotate every day, empty or not** (outside review, 21.12). An empty day used to skip the
  rotation, so an older log could outlive the three days the privacy page promises; `ifempty` and `maxage 3` keep it.
- **A wallet scan is never clean on a stale list** (outside review, 21.12). A holding judged on an issuer list past its
  last successful read now carries `list_stale` on its row and in the answer, the scan is `incomplete` (a look-alike
  stays `lookalike`, not complete), and the /scan page, the API lead and the MCP `scan_wallet` text say so.
- **simulate_buy and check_before_buy name a symbol only when it is a plain ticker** (outside review, 21.12), as
  verify_stock_tokens does; a listed token whose name is read from its contract (Dinari's) is labelled as data.
- **A wallet scan keeps no verdict judged on lists that changed under it** (outside review, 21.12). When a chain's issuer
  or look-alike lists change while the scan runs (an address added, removed, moved between lists or re-classed), every
  holding on that chain is said again as `unknown` (`inventory_changed`), never a look-alike or an original the final
  lists may not support; the scan is `incomplete` and asks to be run again.
- **A wallet scan streams no verdict before its last list check** (outside review, 22.12). While chains are read the
  stream carries progress only and a found balance shows as a pending card; every holding is sent after the final
  comparison of the lists, already reconciled with them, so a dropped connection never leaves a verdict the lists no
  longer support.
- **A wallet scan marks every verdict on a list that lapsed before the answer** (outside review, 22.12). A chain whose
  issuer list is past its last successful read when the scan ends has each of its holdings marked `list_stale`, even
  one judged while the list was fresh. The home page terminal now says a scan is not the whole answer when a list is
  stale or changed during the scan, as /scan and `/api/scan_wallet` do, and the `scan_wallet` tool says what these
  flags mean. A look-alike moved to imitate another original counts as a list change.
- **SEO review leftovers** (outside review of the 22.12 SEO work).
  - `/api/`, `/API` and other spellings of the API's root answer the API's JSON 404 again, never a 301 to the HTML
    reference page: an agent that joins a base URL with a slash reads codes, not pages.
  - A move that carries a query is not cached; one without a query is cached for an hour as before. A POST to a page
    such as `/scan/` is refused (405), never moved.
  - A docs page never says it was updated on a day after the server's today, even if the changelog is dated ahead; the
    day on the page, in its JSON-LD and in the sitemap is the same.
  - `/terms` and `/security` show their own trail (Proof of Stock, then the page) and carry the same two steps as a
    BreadcrumbList, instead of the docs trail.
  - That day is checked on every request, as the sitemap's is: once the release day comes, the docs pages, `/terms`
    and `/security` say it without a restart.
  - `/API`, `/Mcp/…` and `/Verify/…` are the API's, the MCP server's and `/verify`'s in any case of the letters: a
    browser gets their JSON 404, never the page.
  - A 404 asked for with `?format=md` is the JSON, never the HTML page, and an Accept weight written with spaces
    (`q = 0.5`) is read.
- **/scan is in the sitemap, and every page has one address** (SEO work, 22.12). The wallet scan was linked from every
  page's bar but missing from sitemap.xml; it is listed now, and a test fails if the bar or the footer links to a page
  the sitemap does not list. A link written with a trailing slash or in other letters (`/scan/`, `/Scan`, `/Docs`)
  answers one 301 to the page's own address, query kept; `/index.html` goes home, and `/terminal` goes to the home's
  terminal (`/#terminal`). The API and `/mcp` are never redirected.
- **No allow on Base while the sequencer is not up, whatever the policy turns off** (post-deploy audit, 09.12). A
  policy with `max_premium`, `max_reference_age_s` and `max_price_impact` all off got `allow` from `check_before_buy`
  while Base's sequencer was down or in its grace hour, because only those three rules were held to it. Now
  `simulated_buy`, which no policy turns off, is `unknown` with `reason: "sequencer_not_up"` too when it held, so the
  decision is never `allow` meanwhile; a `simulated_buy` that failed still denies.
- `/api/history/series`: only the bare probe, with no query at all, gets the 402 offer first. A question that is asked and malformed (a wrong token, a bad date) gets its 400 before any offer, so a client that pays on a 402 never buys a pass for a request that could only be refused.
- **A restart holds a payment for its whole step, not only its purchase.** The stop now waits from the moment a
  payment header is accepted (before the paid MCP call reads its body) to after the purchase and its bookkeeping, and
  a payment that would start once the stop is over is refused with a 503 ("not taken: send it again"), never started
  under a process that is exiting. A held payment the route refuses before taking it (415, 400, 413) does not hold the
  stop. Outside audit of the settlement fix.
- **A deploy stops when the host's systemd units are behind the release's** (23.12). `scripts/ship.sh` deploys code and
  never a unit, so an installed `stp-web.service` behind the release's left two Environment lines and a StateDirectory
  without effect for a day. Before deploy.sh, for a deploy and a gate alike, `scripts/units-drift.sh` now compares every
  file of the release's `deployment/systemd/` with `/etc/systemd/system` and stops on a unit that differs or is not
  installed, or installed but not reloaded, naming each (on `--rollback` it warns and goes on); units deliberately absent from the site host are listed with their reason in
  `deployment/systemd/NOT-INSTALLED.txt`. It reports only: installing a unit stays a step by hand
  (`deployment/RELEASING.md`, "A deploy stopped on unit drift").
- **/demo's short list counts the rows it drew** (outside review of the short list). The five rows kept and the
  "+N more" count used to come from the verdicts, while rows were hidden by address. A row with no verdict, or a row
  judged twice, could be hidden without being counted. Both now come from the rows in the list, and a row with no
  verdict counts as "not checked".
- Test hardening: the browser canary's warn-Original check now requires exactly one buy line. The short list's browser
  lock now requires a browser, so it can't pass by running nothing. The short list's browser test now settles every
  DevTools call, with a 30 s timeout or when the socket closes.
- **KyberSwap's "token not found" is no route, not an outage** (core-truth audit, 10.12). Its 4xx code 4011, which it
  gives for a token it does not know (most of Dinari's dShares on Base), was said as `aggregator_unavailable`; it is
  now `no_route` with `reason: "token_unknown_to_aggregator"`, in the quote and the sell-back. A 5xx carrying it stays
  an outage.
- **Outside review of the sell leg** (10.12). Any failure of the sale is `sell_reverted`, whatever its revert data
  (a string, a custom error, a `Panic`, none, out of gas); only the router's own minimum-out is told apart. On an exit
  quoted at the very block the sale runs on, that minimum-out is `sell_tax_suspected`, with the shortfall, and fails
  `check_before_buy`; on an exit quoted elsewhere it stays `unknown`. A sale that could not be read makes
  `simulated_buy` unknown (`sell_leg_unknown`), and a dry run with no sale run after it unknown too
  (`sell_leg_not_run`), strict or not, so the decision is never ALLOW, instead of leaving the buy's own pass. KyberSwap's "token not found" is read
  only from a 400 with code 4011: a 401, 403, 404 or any other code is the source unreadable.
- `check_before_buy`: a wallet given and an answer with no dry run at all makes `simulated_buy` unknown
  (`dry_run_missing`), never ALLOW. The guard example (agent-buy) ends unverified (exit 4) on a dry run that would
  succeed with no sell leg, saying "sell leg: not run".
- **A co-issuer list whose last read failed no longer gives `buy_ok` on /verify** (outside review, 21.12). The stale
  flag now comes from the list that decided the match, so the answer is `list_stale`, `ask_again_later`, as it is
  for the chain's own issuer.
- **/denylist.json says when its check used a last good list** (outside review, 21.12). Each chain's source carries
  `list_age_s` and, when the latest read of an issuer list failed, `list_stale: true`.
- **A stop that fails is no longer silent.** When the site's stop rejects (the day's files not written: no space, no
  permission), the process used to exit 0 as if all was well. It now writes one `[stop] ALERT the stop failed` line
  and exits 1, so systemd marks stp-web failed and its OnFailure alert fires. A restart still starts the next process.
  Outside audit of the zero-drop restarts.
- **Terminal `scan`: a summary missing a count, or one that read nothing, is "we could not scan", never "no tokenized
  stocks here"** (outside review of #637, 18.12). The verdict's cautious branches are now tested: one of two chains busy,
  tokens that did not answer, a stream that ends before its summary, and the two clean answers.
- The terminal test's locks pass `--required`, so a lock runner with no browser fails them instead of reading the skip as
  green.
- **Terminal `widget` prints /widget's own demo ticker again.** /widget moved its demo to Coinbase's `NVDAc` (on Base the
  bare `NVDA` is Dinari's symbol); the terminal still named `NVDA`. It now takes `DEMO_TICKER` from the widget page.
- **Terminal `scan`: a chain is named as scanned only when it read every contract it set out to read** (outside review
  of #647, 18.12). A chain with no error that read none of its contracts was named in "No tokenized stocks here"; now
  the answer is "Not the whole answer". A summary with no `unread` count, or whose total read is none, is "we could not
  scan", never clean. A summary missing a count no longer says "Nothing was read" when it read some: it says the answer
  came back incomplete.
- **The text rules run in the deploy gate again** (outside review, 12.12). The gate runs `npm test` in a release built
  from `git archive`, which has no `.git`; `scripts/text-hygiene.test.mjs` listed its files with `git ls-files`, got
  none, and passed over nothing in every deploy. It now walks the release with the rules of `.gitignore`
  (`scripts/lib/repo-files.mjs`), and in a checkout it also reads new files that are not ignored, so a file is checked
  before it is committed. A copy of the tree with no `.git` is part of the test: it must pass, and a dash planted in it
  must fail it. A release's own `.release-*` files are ignored.
- **A ticker names a symbol, not a share** (hotfix after the ticker form went live, 15.12). On Base, Coinbase's `NVDAc`
  and Dinari's `NVDA` are one share under one ISIN, and the search calls both exact for either name. So every Base
  ticker that Dinari also lists (`NVDAc`, `TSLAc`, `AAPLc`) was refused as ambiguous. Now, for a ticker, only a token
  whose symbol is the ticker counts. Coinbase's symbol less its "c" counts only when no token has the ticker as its
  symbol, and a token matched by its ISIN alone only when the query is an ISIN. `NVDAc` is Coinbase's token, `NVDA` on
  Base is Dinari's, and the ISIN names both (refused as ambiguous, with both candidates). Two lists with the same exact
  symbol are still refused, never a pick.
- **A token page given no word on its lists says they were not read** (outside audit, 18.12).
  - A caller of `tokenFaq` or `tokenPage` that passes neither `missing` nor `staleCo` is treated as having read none
    of the lists. It no longer gets "None flagged in the last 14 days", and no other contract is ruled out. The site
    always passes both, so its pages are unchanged.
- **Share-card housekeeping** (outside audit, 17.12).
  - The page and the picture's route take the card's name from one helper, and the page reads its look-alikes once
    per build.
  - A clock stepped back no longer leaves the drawing budget spent.
  - An unsigned card link drawing nothing now has a lock.
  - The digest's `generatedAt` comment now says what the code does: the oldest list time.
- **A token page given only half of what was read says nothing is clean** (outside audit of #618, 18.12). A caller
  of `tokenFaq` or `tokenPage` must pass both `missing` and `staleCo`; if either is left out, every chain counts as
  not read. One helper, `listsRead`, decides this for both functions. The site always passes both.
- **The counts card sums every list we hold** (09.12). The issuer tokens are now each chain's own issuer list and every
  co-issuer list on it (Dinari's on Base, Ondo's on Robinhood Chain), and the look-alikes every chain's published
  list, whether or not the page shows the chain: before, the card summed Base's own list and Base's look-alikes alone,
  because the landing hides Robinhood Chain. Each title names the lists or chains it sums. A co-issuer list counts only
  while fresh, and one not read makes the tile a dash, as any other list does.
- **The type check and the ratchet leave out host files the `.gitignore` names.** A module that lives beside a deploy
  tree but is never tracked (the paid-pass module, `evm/core/stocks/x402.mjs`) was counted as an untyped module on the
  host and failed the deploy gate, though CI, which never has it, passed. The scan now skips the plain paths the root
  `.gitignore` names, read from the file itself, since a deploy tree has no `.git`.
- **`/verify?signed=1&receipt=1` carries the receipt's attestation** (23.12). With both signed verdicts and EAS
  attestations on, a signed answer asked with a receipt built the receipt on its own: it had no `attestation` and no
  `attestation_status`, and a negative verdict's receipt had no `lists_read`. The receipt is now built once, the way
  `?receipt=1` builds it, for a signed answer and a plain one alike. Test in `apps/eas-attestation-web.test.mjs`, lock
  `verify-signed-receipt`.
- **A restart no longer splits a day's visitors in two** (owner, 09.12). The visit counter's daily pseudonym used a
  salt held in memory only, so every restart of the server (every deploy) made the same caller a new visitor for the
  rest of the day, and the day's counts of visitors, MCP callers and API callers went up with each deploy. The day's
  salt is now kept on disk for that day only (`visitors/visitors.salt` in the counter's folder, 0600 in a 0700
  folder, written whole, outside the backup) and is overwritten by the next day's at midnight UTC, so yesterday's
  pseudonyms still cannot be recomputed. It is never logged or served; a folder that cannot hold it keeps the old
  behaviour and says so once. The 30-day agent count already kept its salt and its day on disk and was not affected.
  `docs/legal.md` and `deployment/STATS.md` say so.
- **The MCP watch's hourly scan counts as ours on /stats** (coordinator, 23.12). The watch scans the docs' example
  wallet once an hour with its own partner key, and "Wallet scans" counted it as a stranger's. A scan served on one of
  our own partner keys (`STP_STATS_OWN_KEYS`, key ids on the host) now counts under own and its row says own. It is
  recognised by the key the server verified, never by the wallet (outsiders scan the docs' example too) and never by
  the user agent. Days already written are left as they were.
- **Watchmen that cannot go silently green** (outside review of the browser canary). Each of these could have read as a
  pass while the site was broken:
  - The page checks measure only the page itself, once it has come up with what it is for. An error page, a blank
    page or the page before no longer passes. On a phone's width, the page is held to the device's width, because the
    browser widens its layout to fit a page that is too wide.
  - The Demo Agent's simulated buy passes only on the cards that show success: a quote inside the limit, the swap
    simulated, and no stop. "The simulated buy could not be made" now fails.
  - The terminal's typed lookup is read from its own answer, not from the whole page, where the passport before it
    still says Issuer-listed.
  - Only the refusal of Cloudflare's beacon script is known noise. A line that names Base's RPC or any other host is
    never noise.
  - The program canary asks for the page the way a browser does, accepting HTML. Cloudflare injects its beacon only
    into such a response, so the check had been blind to it.
  - The host canary counts every check a group owes: a group that answers with nothing, or with less, has failed.
  - The demo's CSP browser test, when its browser is skipped in CI, counts the checks that did run and fails on any of
    them, instead of printing 0/0.
- **The host canary runs as its own user** (`stp-canary`), not as `pos`, because Chrome runs there with
  `--no-sandbox`. It has no home, and its state directory is open to read so stp-health can read the state.
- **Alert text that a page or GitHub controls is made safe before Telegram**: plain ASCII, no markup, capped, and a
  host that is not ours or a named service has its dots written `(.)` so Telegram does not make it a link.
- **The test of the deploy gate's `POS_BROWSER_TEST=off` can go red.** Each browser suite must say that `off` is why it
  skipped. With a browser that will not start, each suite must fail, never skip, both with neither setting and in CI
  under `required`. Suites are found by any way of driving a browser, never fewer than the nine known.
- **The /impostors layout test's own-fonts check looks for each face.** It requires Onest and Martian Mono to be
  declared by the page and loaded. `document.fonts.check()` alone is true for a family that has no face at all.
- **A browser test that cannot start its browser must fail as a launch failure.** The off test and the /demo CSP skip
  test used to accept any non-zero exit. They now require exit 1 and a FAIL line saying the browser did not come up.
  Three cases go red:
  - a run killed by a timeout;
  - a script error before launch;
  - a "Skip" in any case.
  The canary test now says so when its browser did not start, instead of crashing.
- **Canary alerts carry no live link and no @handle.** On their way to Telegram:
  - every dotted name that is not ours loses its dots, whatever its ending;
  - a stranger's link loses its scheme;
  - `@name` becomes `(at)name`;
  - look-alike letters are dropped before the rule runs, so they cannot hide a host.
  A test follows a page's words from the check to the state file to the alert.
- **The browser canary's list of owed checks is checked both ways.** Every name a passing group gives must be on the
  list. This includes the Demo Agent's and the terminal's console checks, so the host canary now notices if they stop
  answering.
- **CI's test job gets 20 minutes, up from 10.** The browser canary's fixture deliberately waits out the live checks'
  timeouts. Since it joined, the suite takes about 10 minutes, so main's runs were cut off before the end.
- **The widget no longer turns a healthy Dinari card amber** 15 minutes after each read. Dinari's list on Base is read in
  full once a day and checked for a change every 15 minutes; the card held every list to 15 minutes. It now takes a
  co-issuer list's own window, only for the issuer that listed the token and only on a chain that co-lists it; every
  other list keeps 15 minutes.
- **The /widget demo and the how-to ask for `NVDAc`**, Coinbase's NVIDIA on Base, the same token as the address
  example. The bare `NVDA` on Base is Dinari's symbol, so the old demo showed Dinari's token.
- **The catalogue text says how to get the 30-day key** (outside review of #629, 18.12). The `/openapi.json`
  description and its `x-guidance` now name the `X-POS-Key` header and the address to ask for a key at, as the key's
  own terms do, so an agent that needs older impostor case events has a way to get them instead of guessing.
- **The catalogue text no longer sells old impostor case events with the pass** (outside review of #595, 18.12). The
  `/openapi.json` description and its `x-guidance` said the x402 pass also bought case events older than 30 days. Since
  the 30-day key, those older than 14 days need that key in `X-POS-Key`, and the pass does not open them: both texts now
  say so, as the route's own entry already did.

### Security
- **The guard's agent-buy example holds the whole router call, the token's own decimals, the quote's minimum, and runs
  the exact transactions it hands over** (adversarial review, 12.12). `examples/router-call.mjs` decodes KyberSwap's
  `swap(SwapExecutionParams)` call field by field, and a call that does not re-encode to its own bytes is refused, so
  nothing hides in padding, an overlapping region or trailing data. The executor called, what the router approves,
  where the USDC goes and how much, the fees, the flags, the permit and the executor's program are each held to what
  live builds carry, and anything else is refused. The executor's own program is bounded rather than decoded. The
  token's decimals are read from Base itself and must be the quote's. The build is asked for the slippage that keeps
  its minimum at or above the quote's minimum and the price limit the person is told, and a build under either is
  refused. The approve and the swap, those exact bytes, are run from the signer on Base (`eth_simulateV1`, transfers
  traced): the signer must lose exactly the USDC asked and nothing else, approve nothing else, and the wallet paid must
  receive at least the minimum. A node that cannot run them ends the buy unverified (exit 4), with nothing handed over.
  The example says what is simulated where: the dry run is Proof of Stock's own swap, and the final run is these
  bytes, which does not run the sale after them.
- **The example prints a guard or passport answer as codes and addresses only; guard 0.6.5** (outside review, 12.12): a paused
  list from the passport was printed as the service wrote it. The AgentKit action gives the model the guard's reason as
  one plain line and a decision the guard knows, and says ALLOW for an unknown decision only when failOpen was set.
- **Locks for the reviewed edges** (outside review of #545, #548 and #550, 15.12): the stp-peg read alone after a
  failed batch is held to one node; the pool rule's checks are split so each lock mutation names the case it breaks,
  with a 20-byte single-id case for the Uniswap v4 route.
- **Known limits, guard 0.6.7:** a standalone check remains advisory; the host must execute the guarded buy action to bind the check to the amount and swap. The journal's existing same-user rewrite limit remains.
- **Known limits, guard 0.6.8:** none new. The journal stays tamper-evident, not tamper-proof: whoever can write its
  files can still rewrite the chain and its head (L4). Accepting a head that is behind means lines appended after a
  stale head verify when they chain from it, which that same writer could already do by rewriting the head; a line
  dated up to 5 minutes before the one above it is a warning, not a failure. Written down now, though not new: the
  guard reads no trading halt and no pending multiplier on any chain, so its allow says nothing of either; the
  server's `check_before_buy` reads them, strict on Base by default.
- **Known limits, guard 0.6.6:** the journal file is tamper-evident, not tamper-proof: an agent running as the same
  user can rewrite the whole chain and its head, and it still verifies. A head the guard had to rebuild
  from the files (its own lost) vouches only for the chain inside them, said as "head rebuilt". An allow list matches by
  case alone: an issuer outside `SUFFIX_C_ISSUERS` that wrote a stock as its ticker plus a c is not allowed by an allow
  of the plain ticker (refused, never bought). A list entry written all in lower case (`nvdac`) is a literal ticker
  (NVDAC), not the issuer's form. Unchanged: a swap sent without the guard, a policy the agent can write, and
  `failOpen` (README, "What it does not protect against").
- **No swap with a fee is dry-run or handed over** (owner, 09.12). KyberSwap's build builds whatever fee the route
  summary it is sent names (`extraFee`), added or raised on the way, without a new route. We never ask for a fee, so
  `simulate_buy` no longer sends a summary that names one to be built, and no longer dry-runs a built swap whose
  `feeReceivers` or `feeAmounts` are not empty: both are `unknown` with the new reason `build_has_fee` (schema and
  reason lists updated), said in the summary, never run as the route quoted. The agent buy example of the guard does
  the same before building and before handing a swap to the wallet, and refuses a swap whose fee lists cannot be read
  (the example is not shipped in the package: no version bump). Two new locks, `kyber-build-no-fee` and
  `agent-buy-no-fee`; the example's tests now build the router's real calldata.
- **A new listing gets no verdict for its first hours, and is checked on the chain** (threat review, 11.12). An address
  slipped into an issuer's list was answered as listed at the next read, and could be bought at once.
  - An address new on an issuer's list (Coinbase, Robinhood, Ondo, Dinari) answers `503` with `reason: newly_listed`,
    `listed_since` and `hold_until` for 6 hours (`STP_NEW_LISTING_HOLD_H`): `/verify`, the passport, `simulate_buy`,
    `check_before_buy`, the MCP tools and the token list give no verdict, never "listed" and never "not listed". When
    it appeared is kept across restarts, from the registry archive; an address removed and added back is new again. A
    list read with no archive and nothing kept gives no age: Coinbase and Robinhood addresses wait for the chain check,
    co-issuer addresses the window. A new real listing becomes buyable after the hold.
  - One read that adds more new addresses than the issuer's cap K (`STP_LIST_GROWTH_MAX`: 50 for Coinbase, 20 for the
    others) holds all of them for 24 hours (`listing_burst`, `STP_LIST_BURST_HOLD_H`), then the chain check; nobody
    releases them by hand, and `list-burst:<chain>` is information only.
  - A new Coinbase or Robinhood address must be shown, on two operators' nodes, created by the issuer: a transaction
    from the issuer's pinned deployer straight to its factory, successful, holding the factory's creation log for that
    address. Same code or the same beacon is not enough. Until then `chain_unconfirmed`, and
    `list-unconfirmed:<chain>` alerts once its window has passed.
  - **No issuer list on the server is never a buy (guard 0.6.9):** `/verify`'s 503 "registry unavailable" now carries `reason: registry_unavailable`, and the guard refuses it with `source_down: registry_unavailable` even with `failOpen`, also from a server that says it only in `error`. `failOpen` now covers only a 503 or network failure of proofofstock.com itself.
  - **Upgrade the guard:** guards below 0.6.9 do not know the new hold reasons and may fail open on them: upgrade.
  - **`@proofofstock/guard` 0.6.9**: those three reasons are never bought, whatever `failOpen` says; nor is an
    address whose issuer list is unreadable, stale or throttled. `failOpen` now covers only our own outage. The refusal says
    which in `source_down` (`no_list_proof`, `stale`, `too_old`, `unknown_age`, `cross_check_throttled`,
    `cross_check_unavailable`, `cross_check_no_recipe`).
  - Wherever anchors are described: an anchor timestamps what we said and when, not that it was true.
  - A co-issuer's new listing (Ondo, Dinari) waits on every surface, not only `/verify` and the passport: search
    (`/api/find`, `find_stock_token`) names it under `held` with `listed_by`, never in `co_issuer_matches`; the ticker
    page shows it held; the sitemap has no page for a share only such a listing names. A search whose exact match is a
    held record, the chain's own or a co-issuer's, answers `cannot_tell` with `coverage_verdict: "none"`, never
    `not_listed` and never `issuer_listed`.
  - A first-listed time of 0 or below, or a window that is not a number of milliseconds, holds; it is never read as a
    listing from 1970.
  - A chain check that nodes of two operators contradict (the creation was not the issuer's) answers `factory_conflict`,
    the reason every guard since 0.3.1 and `check_before_buy` refuse whatever `failOpen` says, never a wait. One node
    alone (an empty receipt, no code) decides nothing: still held, asked again.
  - Every hold answer carries `held: true` (except our own mirror outage), and guard 0.6.9 refuses an answer so marked
    whatever its reason (`reason_code: listing_held`), so a hold reason added later is never failed open.
  - A held answer's evidence carries only our own codes, operator domains and times: never a node's text or URL.
  - A read of an issuer's list that drops more addresses than the cap K is a failed read, not removals (an empty or
    short answer re-listed every token as new); the same short list read again an hour later is a real delisting. In
    the archive, a torn line anywhere is left out, and the timeline is read once per change.
  - **Known limits, guard 0.6.9:** the hold is decided by proofofstock.com; the guard refuses its three hold reasons but
    does not time a new listing itself, so with `crossCheck` off an answer that calls a new listing listed is believed.
    Guards before 0.6.9 may let `failOpen` buy a held listing or one whose issuer source was unread.
- **A stranger's text never reaches an agent as ours** (adversarial pass, 12.12). The sentence every MCP answer opens
  with is built from our own words, numbers, validated addresses, an issuer's symbol of the right form and codes; anything
  else is said as "in the JSON". `structuredContent.summary` is always that sentence: a provider field named `summary`
  no longer replaces it. Every string of an answer, in `structuredContent` and in the JSON text block, is one visible
  line and bounded; a token creator's symbol and name are labels that lose markup and links, the ellipsis counted in
  the cap. Errors are bounded too, a verify status other than ok fails the batch, and a protocol error repeats a
  caller's tool, method or argument name only when it has the form of a name. U+0085 and U+2800 now separate words.
- **Each caller's share of the minute's node answers, on a busy minute: being phased in** (outside review, 22.12).
  `simulate_buy`, `/api/simulate` and `check_before_buy` share the server's node answers per minute. Before this, a
  handful of addresses could use up every answer open to callers without a pass, and one pass could use up the rest,
  including the share kept for pass holders. Once the rule is switched on, after seven tenths of the minute's answers
  are used each caller is held to a quarter of the answers open to it: a quarter of the free answers without a pass, a quarter of the cap with
  one, and a quarter of the share kept for passes. A lone caller on a quiet minute sees no change. A caller is its
  address (IPv6 by its /56), or its partner key from any address. Until then a call past its share is answered as
  before and only counted. Once on, past its share a caller gets the same `node_busy` 503, with
  `retry_after_s` and `Retry-After` the seconds until its oldest answer of the minute expires, and no `skip_queue`.
- **A wallet scan costs a quarter of the node calls it did, and pass holders keep a share of the scan budget**
  (outside review, 22.12).
  - Balances are read 500 tokens to a node call instead of 100; the host may size it (`STP_SCAN_BATCH`, 50 to 1000).
  - A batch the node does not answer is asked again at half the size, down to 50, before the chain is
    `node_unavailable` as before; the smaller size is kept for that chain for an hour and shown in `/api/status`
    (`wallet_scan.batch`).
  - Each batch goes out as one `eth_call`: the multicall helper no longer splits a scan's batch at its own chunk size,
    so the calls made are the calls the budget counted.
  - Being phased in: where passes are sold, a quarter of the scans' node budget will be kept for callers with a pass
    or a partner key. Those callers still keep to their own quarter. Until the rule is switched on, an unpaid scan that
    reaches into that quarter is served and only counted.
  - `/api/status` `wallet_scan.paid_reserve` gives the calls kept.
- **Five wallets a day from one address: being phased in** (owner, 22.12). Once the rule is switched on, `/scan`,
  `/api/scan_wallet` and the MCP tool `scan_wallet` together scan at most 5 distinct wallets a UTC day from one address (IPv6 by its /56). A wallet already scanned today
  may be scanned again, and a live pass or a partner key is not counted. Past it: a 429 `rate_limited` that says when it
  resets (`reset_at`, 00:00 UTC) and that a pass lifts it; the /scan page shows those words. Until then a sixth wallet
  is scanned as before and only counted. Only keyed digests are
  held, in memory, under a salt drawn each day: never the address or the wallet.
- **New refusals are phased in.** The node-answer share, the scan reserve and the daily wallet cap each have a switch
  (`STP_MODE_NODE_SHARE`, `STP_MODE_SCAN_RESERVE`, `STP_MODE_SCAN_DAILY`: `off`, `shadow` or `enforce`; `shadow` when
  unset). In shadow the call is answered as before and only counted, and the daily rate-limit digest adds a
  `would-have-refused` line of counts of calls per rule, never a caller.
- **/mcp refuses a malformed request before it takes a payment** (pentest, 14.12). The Content-Type, protocol-version,
  size and JSON-RPC shape checks now run before the rate and payment gate, so a client over its free minute that pays
  with a request that would be refused is told why and nothing is settled. The request is still counted against the
  minute before its body is read, so a malformed one costs a unit and a client past its minute is answered without it.
- **The failed-payment count per client has a bound** (pentest, 14.12). The table keeps at most 10,000 clients' windows,
  oldest first, and drops expired ones from its front, so a failure never walks the whole table. A window dropped early
  only gives that client its five tries again.
- **Each /privacy sentence is tied to its source by behaviour, not by its own constants**: the counter and the bot
  run and delete, the Sentry reporter runs with a DSN and an error carrying a request, every route that takes a
  wallet is called with one in its URL, every CSP the server sends is read, the payers and the buyers' stats run.
  A lock per source.
- **The probes' partner key goes only to our own site** (outside review, 22.12). It used to go to any https address, so
  a mis-set site, or a redirect the MCP watch followed, could carry it to another host. Now it is sent only to
  proofofstock.com over https or to the host itself over loopback, and the MCP watch follows no redirect, as the other
  probes already did.
- **A node call that may carry a wallet never follows a redirect** (outside review, 21.12). The JSON-RPC calls of the
  wallet scan, the dry run and the issuer's transfer rules say `redirect: 'error'`, as the KyberSwap calls already
  did, so a 307 cannot resend a wallet to another host.
- **The terms say the counter holds the address of any MCP request for a day, not only of a tool call** (outside
  review, 21.12): that is what the code keeps.
- **Agent test store: look-alike lists stored once, and old Not passed results make room over the cap** (security
  review, 14.12). A test's record and its receipt carry the look-alike lists by hash, as they already did the issuer
  lists, so a test takes a few KB on disk however long the published list grows. When the store is over its cap after
  the regular sweep, the oldest Not passed results are removed before their 90 days so new tests can start; a Passed
  result is never removed for room. Receipts read the same: the lists are put back in place before a receipt is served,
  and records written before keep theirs in place and are graded as before.
- **Paid passes: a lost ledger never grants a replayed payment, the facilitator's word is checked, and reverts block only
  their payer** (outside review, 12.12). The paid-pass module is pinned to a new copy.
  - After a start with no readable ledger, a payment already used on chain is not granted on the lookup for one
    validity window. A payment our own wallet sent is never granted that way. Both go on the reconcile record.
    A ledger that cannot be written stops new sales; a lookup with no answer goes on the record and the payer retries.
  - Facilitator path: the settle is recorded before it is sent. A success naming another transaction goes on the
    record and is not counted against the payer. A 5xx "not settled" is not believed. The payer is the one in the
    authorization.
  - **New rule (owner decision 12.12, replacing the rule of 24.11):** a revert blocks only its own payer and never
    pauses selling, since a payer can cause one at will. Selling still pauses when payments from many payers fail for
    a reason a payer cannot cause. The day's gas budget caps what reverts cost. Two risks remain, accepted with the
    decision: an attacker with many wallets can spend the day's gas budget, after which our own wallet settles nothing
    until the next day (payments through Coinbase's facilitator go on); and the authorization is not checked again
    right before the broadcast.
  - A payer's retry for our own transaction that turned up reverted after the watch gave up now ends in a final
    answer: the pass if another transaction paid us, "your USDC did not move" once the authorization expired unused (two
    answers at two blocks), or the record when it was used elsewhere. Before, it was "not known yet" on every try.
  - The reconcile record on `/api/status/payments` names a payment without a transaction by a ref whose payer half is
    now salted, so it cannot be matched to an address by hashing addresses.
  - The authorization state USDC returns is read as a bool: 0 or 1; any other answer is unreadable and never written off.
  - A cancelled authorization reads as "used" too. After a revert, or at the end of a watch, a cancel found on chain
    (USDC's AuthorizationCanceled for the payer and nonce) is now "your USDC did not move", with nothing on the record.
    Before, it stayed on the record as used elsewhere, with "refund by hand".
  - A payment found already used on chain whose sender the chain does not name (no `from` in the receipt, and none
    from the transaction) is treated as our own unrecorded settlement: never granted, on the record.
  - After the facilitator was asked to settle, only a reason it gives before any send (its invalid_* and insufficient_*
    reasons) means nothing moved. Any other "not settled" with no transaction, settlement_failed among them, is unknown:
    on the record, and the buyer is told not to sign a new payment and to send the same one again in 30 seconds. The
    retry asks the nonce on chain: a payment found is granted; a cancel, or an authorization expired unused by two
    answers, is "not taken" and clears the record; anything else stays on the record.
  - An authorization the chain shows as used, with no transaction of it found, goes on the record
    (`preempted_not_found`) and the same header may ask again, instead of a silent "already used". A node that gives no
    list of logs, or no receipt for a transaction its logs name, is no answer: on the record, never "not found".
  - A payment ledger that cannot be written is in `/api/status/payments` (`ledger_unwritable`), and stp-health alerts
    on it (`x402:ledger`): every new sale is refused until it can be written.
  - Also: the RPC URL guard reads IPv6 literals, a node's hash in another case is accepted, and the buyer's resource
    is not sent to the facilitator.
  - The payment alerts give words to the four new reasons on the record. For a payment found after the ledger was lost,
    or sent by our wallet with no record, the alert says to check the journal for a pass sold with it before refunding.
- **Paid passes: the public reconcile ref leads nowhere on chain, and a payment with a known transaction gets a final
  answer** (outside audit of the 12.12 fixes). The paid-pass module is pinned to a new copy.
  - A payment on the reconcile record with no transaction was named on `/api/status/payments` and in the stp-health
    alert by a salted payer hash beside the authorization's raw nonce, and one log lookup on chain for that nonce named
    the payer. The ref is now an HMAC of the payer and nonce under the ledger's salt: nothing public matches it. The
    status route drops a ref of the old shape, so it never shows one even beside an older module. On the host,
    `node scripts/stocks/x402-ref.mjs <ref>` reads the payment's payer, nonce and transaction from the ledger for a
    refund by hand.
  - Payments with a transaction are named by their ref too: neither the status route nor the stp-health alert shows a
    transaction any more, since a settlement's calldata names the payer. A late settlement is shown by its payment's
    ref.
  - A payment on the reconcile record is no longer dropped after 30 days. It stays until the pass is granted, the chain
    shows nothing was taken, or a person marks it resolved (`x402-ref.mjs --resolved <ref>`).
  - With no independent confirming node (`STP_X402_CONFIRM_RPC_BASE` off, not public `https`, or the settlement node),
    no payment is written off as expired unused; `/api/status/payments` says `confirm_degraded`, and stp-health
    alerts.
  - A payer's retry for our own transaction with no receipt asked the chain again on every try, forever. It now ends as
    a payment with no transaction does: "not taken" once the authorization is cancelled, or expired unused by two
    answers at two blocks, and the record cleared; anything else stays on the record.
  - The lookups for a payment used or cancelled on chain searched only the last hour of blocks, whenever they were
    asked: a payer coming back later read "none found". They now search the blocks of the authorization's own validity
    window (and, for a cancel, on to the head).
  - The address that sent a payment found on chain no longer reaches the pass receipt or the ledger.
  - An error after our broadcast with no transaction in it is put on the record by the transaction we sent, and the
    payer's retry reads its receipt; a node error no longer blocks the payer.
  - A seller over a ledger it cannot write says so on `/api/status/payments` from its start, not at the first failed
    sale. A start that lost its ledger keeps its no-grant window across a restart inside it.
  - The confirming node's block must be past the authorization's window by its time as well as by its number, and a
    block time that is not hex is no answer. The confirming node is `STP_X402_CONFIRM_RPC_BASE`, now in
    `deployment/PUBLISHING.md`.
  - Coinbase's facilitator: a `/verify` with no answer (a timeout, a 5xx, a body we cannot read) sent nothing, so it is
    no longer put on the reconcile record. The buyer is asked to send the same payment again shortly, and told the
    USDC did not move when the chain says the authorization is unused. Before any "not taken" or "try again" at
    `/verify`, the chain is asked whether the authorization is already used: used, it is looked up as a payment
    someone else sent (a pass only if it paid us); after a lost ledger with no answer from the chain, the buyer is
    told not to sign a new payment. The facilitator's "may already be used" reasons are one list, shared by both
    checks.
  - Fourth review round. A `/verify` refusal when the chain does not answer whether the authorization is used is now
    "not known yet, do not sign a new payment" with the ledger intact too, never "not taken". The reconcile record is
    bounded: a payer or a client with three payments on it buys nothing more until a person resolves them, a full
    record refuses new sales and says so (`to_reconcile_full`), the same payment again is one entry, and a cancel
    signed long before the payment is searched for a week back, so it is "not taken" and no entry. A payment resolved
    by hand stays closed in the ledger: a replay of its header is never settled or granted again. `x402-ref.mjs --resolved` appends a ref
    once, hands the file to the ledger's owner when run as root, and the lookup says when not to refund yet.
    `confirm_degraded` reads anything but a plain false as degraded. A late settlement no ref names is only counted
    on the status and alerted by its count. Past the first five reconcile alerts, one alert counts the rest by reason.
  - Fifth review round. A payer at the record's bound is asked about on chain before any refusal: a payment it
    settled to us itself gets its pass, and "not taken" is said only when the chain shows the authorization unused.
    An authorization used by a transfer that did not pay us is not ours, with no entry and no alert; only what the
    chain cannot settle goes on the record, and the kinds an outsider could make are limited per payer and in all,
    with sales going on when that limit is reached. An empty week-wide search is remembered per authorization. The
    client half of the bound applies only to a payer with an entry of its own, and a paid payment is answered before a
    ref resolved by hand: closing a ref gives no pass and ends none that was paid for, and a replay is never settled
    or granted again (x402-ref.mjs and PUBLISHING.md say the same). `x402-ref.mjs` refuses a link or any non-regular
    file at `<ledger>.resolved` or the ledger, and holds the refund for any reason it does not name as refundable; the
    stp-health alert holds it too for a reason it has no words for.
  - Sixth review round. "Not ours" only with certainty: a receipt status of 1 or 0x01 reads as success, and a use
    that cannot be matched to the presented header stays on the record, never deleted. A payment the record could not
    take is told so, with its ref and where to write, never "a pass or a refund"; the count of those is on the status
    (`to_reconcile_refused`).
  - The RPC URL guard also refuses 192.0.0.0/24, 198.18.0.0/15, the local-use NAT64 prefix, and 6to4 addresses of a
    private IPv4.

## [0.11.0] - 2026-12-07

### Added
- **The mark moves where a check happens** (owner, 07.12). On the main page the shield in the header draws itself once in a visit: the outline, the disc, a beam that checks it, a tick, and the band back in place. In the terminal a beam passes over a small mark while an address is being checked, and the answer draws a tick or a cross on it in the answer's colour, beside the words "Issuer-listed" or "Not on the issuer's list". A request of ours that fails stays a plain line with no mark: the cross is an answer, not an error. With reduced motion every mark stands still. The page is served with the finished mark and no new file is loaded: the shapes are in the page, the motion in `style.css`, and `app.js` only names the moment.
- **`/openapi.json` describes the API, not only the pass** (outside audit, 07.12). It now lists `/verify`, `/api/passport`, `/api/simulate` and `/api/check_before_buy`, each declared free (`security: []`, which x402 catalogues skip rather than probe for a 402), and the paid `/api/history/series` beside `/api/pass`, with examples that pass its input checks. The series' 402 carries its own Bazaar description of the call, as the pass's does.
- **`context.token_pause` in `simulate_buy`** (Robinhood Chain): the token contract's own `paused()`, read for the answer at a pinned head, with its block, time and, when there is no answer, why (`unreadable`, `rpc_unavailable`, `timed_out`). `null` on Base, where the pause is in `context.transfers`.
- **`check_before_buy` names an allow that rests on rules with nothing to read** (methodology review, 07.12). Every answer carries `allow_basis` (`checked`, `partly_unverified`, or `null` when it is not an allow) and `unverified_rules`, the enforced rules that held with `basis` `not_reported`, so a program sees the exception to "no evidence, no claim" without parsing the sentence. Strict stays off by default.
- **The daily anchor covers the pool life events and the look-alike list** (methodology review, 07.12). The manifest now also names `history/pools-<day>.jsonl` of each chain, and `impostors.json` as it stood when the manifest was built, marked `kind: "snapshot"` with the time it was last written; a list rewritten a moment ago never holds the day back, being written by a rename.
- **The methodology says what it assumes and how to repeat it** (methodology review, 07.12): a version and its changes, Assumptions, a Glossary with the formulas, How to reproduce an answer, what `list_proof` lets you recompute (the address set from the issuer; `registry_hash` only against our copy; nothing for Ondo), what an anchor does not cover (the time before it, and the day files are not published), and that `simulate_buy`'s effective premium includes the pool fee and counts the stablecoin at $1.
- **A daily audit of the published readings** (peg audit, 05.12). Once a day `stp-health` reads the day before's peg readings of each chain and tells, in the daily message under its own title, what the site showed that it should not have, or that a reader should know: first any reading that breaks the recorder's own rules (a premium that is not the DEX price over the reference, a reading with neither a premium nor a refusal, a premium with a refusal beside it, a premium against a quote the rule refuses), then premiums shown while trading was halted, from a deepest pool apart from the token's other pools, of 3% or more from an aggregator price alone, or right after the same pool's price jumped. Counts and token symbols only; a clean day says nothing (`scripts/stocks/peg-audit.mjs`, `deployment/ALERTS.md`).
### Changed
- **A pool fall that pool life is still holding is not silence** (methodology review, 07.12). A drop or a drain is written only once every reading has shown it for hours; until then `pool_not_drained_24h` took the quiet as an all-clear. The passport's `deepest_pool_life` now carries `pending_fall` (`{ kind, since }` or null), and the rule is `unknown`, `pool_fall_pending`, while one is held; a block that does not say is `unknown` too.
- **`reference_age_s` in a premium signal** (methodology review, 07.12). `premium_above` and `premium_back` now say how old the issuer's reference was at the confirming reading, in seconds, from the reading's own `reference.age_s`; `null` when the reading carries none. A premium against a reference held since the last close is partly the market moving since, and a reader of the signal alone could not tell.
- **A daily audit of the published readings** (peg audit, 05.12). Once a day `stp-health` reads the day before's peg readings of each chain and tells, in the daily message under its own title, what the site showed that it should not have, or that a reader should know: first any reading that breaks the recorder's own rules (a premium that is not the DEX price over the reference, a reading with neither a premium nor a refusal, a premium with a refusal beside it, a premium against a quote the rule refuses), then premiums shown while trading was halted, from a deepest pool apart from the token's other pools, of 3% or more from an aggregator price alone, or right after the same pool's price jumped. Counts and token symbols only; a clean day says nothing (`scripts/stocks/peg-audit.mjs`, `deployment/ALERTS.md`).
### Changed
- **The mark's band stays inside the disc** (owner, 07.12). The dark notched band used to cross the whole shield; it now runs from one edge of the disc to the other and stops there, so the plate around the disc is clean. One drawing everywhere: `shield.svg` and `favicon.svg`, the shield in the hero, the icon every page and both stylesheets carry inline, `logo.png` (touch icon, `/favicon.ico`, the organisation's logo, the icon in `server.json` and the token list), the small mark in `og.png`, and the Bankr skill's `logo.svg`. File names and image sizes are unchanged.
- **The look-alike list is rebuilt every hour, not every 6 hours** (owner, 06.12). On Robinhood Chain anyone can open a pool, and a copy of a stock could be bought for hours before `/denylist.json`, `/api/impostors` and `check_before_buy` knew it. `stp-impostors.timer` now fires at 23 minutes past every hour; a run that is still going when the next is due is joined, never doubled, and its timeout ends it before the next hour. The symbol search asks DexScreener every run but GeckoTerminal still only every 6 hours (`gecko_swept_at` in `swept-tokens.json`), so the keyless GeckoTerminal budget the recorder shares is spent as before. The health alert for an old list now fires after 3 hours (two missed runs) instead of 8, and the status page calls the list late after 2 hours and down after 3.
- **`check_before_buy` on Robinhood Chain allows only on reads** (outside audit, 07.12). Its impact rule was always `unknown` there, because no pool mid was read beside KyberSwap's quote, so the default policy never allowed; and `transfers_allow_buyer` held as `not_applicable` with nothing read. Now, when KyberSwap's whole route is one pool, `simulate_buy` reads that pool's `slot0` at the block KyberSwap's hop names, never past our head, and one more than 1,200 blocks under it only when the pool has not moved since: a v3-style pool only when one of the chain's known factories names it for the pair at that block, a Uniswap v4 pool only when its key holds to its id, its currencies are the pair's and it has no hooks: the line is then measured (`impact_basis: "single_pool_mid"`, with the `pool_thin` guard). Anything it cannot confirm, a route across pools and a market maker's quote stay `no_mid_at_quote`, as before. It also reads the token's own `paused()`: `true` refuses (`transfers_paused`, no quote); not read is `context.token_pause.paused: null`. In `check_before_buy`, `transfers_allow_buyer` on Robinhood Chain is a deny when paused, `unknown` (`transfers_unread`) when the pause was not read, and holds only when not paused and the wallet's own dry run would succeed (`unknown`, `buyer_unknown`, without a wallet). The `not_applicable` basis is gone: no rule holds without a read. An answer of `simulate_buy` from before this change carries no `context.token_pause`, and is `unknown` there.

### Fixed
- **A Robinhood reference takes both sides of its quote from one source** (methodology review, 07.12). The reference is the token bid and ask Robinhood sends (`tokenBid`, `tokenAsk`), or, without them, its share bid and ask times the token's multiplier. Each side fell back on its own, so a quote missing one token side mixed a token price with a scaled share price, and the mid and the spread were of two quotes. The token pair is now used only when it has both sides; else both sides are the scaled share quote.
- **The methodology's tables of refusals and quarantine windows are written from the code** (methodology review, 07.12). The refusals were listed in another order than the one they are decided in, `implausible_vs_reference` was missing from the methodology, and the quarantine section said one window against three rules. Both tables, and the refusal table of the passport reference, are now rendered from `PEG_REFUSAL_DOCS` (`evm/core/stocks/peg.mjs`) and `KNOWN_BAD` (`evm/core/stocks/quarantine.mjs`) between markers (`node scripts/docs/doc-tables.mjs --write`), and a test fails when a page differs from the code. The docs renderer drops a line that is one HTML comment, the markers; anything else in HTML is still shown as text.
- **A pool of the stock token alone no longer counts as deep** (methodology review, 07.12). A pool's depth is both its sides, the stock token valued at the issuer's price, so a pool holding almost nothing but the stock token read as deep, could be the deepest pool and set the premium, and its depth was the passport's `liquidity_usd`, the thin flag and `check_before_buy`'s `min_liquidity`. A pool now counts no deeper than twice its dollar side (the stablecoin or WETH it holds) where a source says what that side holds: the chain's balances, else DexScreener's amount of each token. That counted depth picks the deepest pool, meets the $10,000 floor, weighs pools in `pools_disagree` and is the `liquidity_usd` written on each pool; the dollar side is written beside it (`dollar_side_usd`, new on readings and in the passport). GeckoTerminal's one figure for a pool still stands. A pool's life (drained, gone) still follows both sides.
- **The passport's reference is the fresher of the last reading's and the issuer's list now** (methodology review, 07.12). The recorder reads the issuer's prices once, at the start of a run every 15 minutes; the site re-reads the list every few minutes. The passport took the reading's reference, so `simulate_buy` and `check_before_buy` measured `max_premium` against a reference up to a run old, and its age called it held while the list had a newer one. It now takes the fresher of the two, of one kind: a Coinbase NAV with the later update time; a Robinhood mid from the reading while the list's mid has not moved past one basis point, and once it has, the list's, aged from when the recorder asked for the reading's quote (the most it can be). New field `reference.read_from` (`reading` or `issuer_list`). `latest.premium` stays the reading's own, against the reference recorded with it.
- **A Robinhood reference no longer looks fresh after a move in its last digits** (methodology review, 07.12). The recorder dates a bid/ask reference from when its mid last changed, and compared mids for exact equality: a move of a fraction of a cent made a quote held all weekend look minutes old, which hid `reference_held_market_closed` and the passport's held age. A mid now counts as changed when it moved by more than one basis point from the mid it last changed to, so a slow drift still counts once it adds up (`REFERENCE_MOVE_MIN` in `evm/core/stocks/registries.mjs`). Robinhood's prices answer carries no session flag to read instead.
- **`/verify` caches a listed answer for a minute, not five** (outside audit, 06.12). A shared cache could keep answering "listed" for 5 minutes after the issuer took a token off its list. Listed and not listed are now both `public, max-age=60`; a stale list is still `no-store`.
- **A Coinbase pause of anything but transfers is no longer lifted by the chain** (outside audit, 06.12). On Base, `simulate_buy` let a current reading of `isPaused(TRANSFER)` replace the issuer's whole `paused_features`, so a token whose list paused MINT and REDEEM was quoted, and `check_before_buy` could ALLOW it, strict or not, while the same list with no chain answer was refused. The chain now decides the TRANSFER pause only; any other paused feature on the issuer's list is refused as `paused`, and `check_before_buy` denies on `simulated_buy`, as it does when the chain gives no answer.
- **`/docs` moves to `/docs/`** (outside audit, 07.12). The index's links are relative, and from `/docs` they led one level up, to 404s; the markdown an agent gets had the same links.
- **The web server's own errors are JSON** (outside audit, 07.12). A method refused, a body over the cap, the proxy's rate limit, a path answered in place or the app not answering came as nginx's HTML page; they are now `{ "error": ... }` with the same code, as the reference says, and their log line keeps no query string. The app's own answers are untouched.
- **Docs that did not match the server** (outside audit, 07.12). The connect tutorial counts thirteen tools; the pay-per-call guide reads the x402 v2 offer from `PAYMENT-REQUIRED` (`amount`, `eip155:8453`) with v1 as a note; the HTTP reference's first example is NVDAc's real contract; the guard's README shows a full address, lists every MCP tool and says the `failOpen` limit once.
- **`check_before_buy` no longer allows on an issuer list it could not read again** (outside audit, 06.12). When a read of the issuer's list fails, the site keeps deciding against its last good copy for up to 15 minutes and says so in `list_proof.stale`; `issuer_listed` held on that copy, so a token the issuer took off while its API was down could get ALLOW. On a stale list `issuer_listed` is now unknown (`registry_unavailable`), listed or not, and the decision cannot be ALLOW; a proof that does not say whether its list is stale counts as stale.
- **`@proofofstock/guard` 0.4.1: a token another issuer lists is never bought, in a batch too** (outside audit, 06.12). `beforeBuyMany` put the batch's `list_proof` (the chain's own issuer) on every result, over the result's own; an Ondo token on Robinhood Chain, which the server answers listed by Ondo with Ondo's proof, then passed the guard's issuer check and, with `crossCheck` off (the default in a browser), was allowed. Each result now keeps its own proof, and a listed answer whose `issuer` is not the chain's own issuer, or is missing, is `unknown` whatever `failOpen` says.
- **A pool that does not trade no longer makes premium signals** (peg audit, 05.12). Single pools that nobody trades keep their price for days, and their "premium" then moves only with the issuer's reference. The readings window now knows, per reading, whether the deepest pool's price stood still since the reading before (same pool, same price). `premium_above` is no longer given when the pool's price stood still at both readings of the crossing; it is given when the pool itself moves while still past the threshold. `premium_back` is unchanged. The passport says `pool_inactive` (a new note, last) when the deepest pool has had one price for at least an hour of readings and its 24 h volume is under $1,000 or unknown. Not a refusal: the premium is real chain state and stays.
- **The pool signals say the hold as it is** (methodology review, 07.12). `pool_drop` and `pool_drained` said "the next reading held it"; pool life writes a fall only when every reading for 2 hours (6 for a pool that blinks) has shown it. The anchor texts on the site, in MCP and in the docs no longer say "every data file".
- **Metric pools on Robinhood Chain are read from the chain** (peg audit, 05.12). Their price is set by an oracle, and they answer neither `slot0` nor reserves, so the recorder priced them from an aggregator alone. One of them, the deepest pool of its token, showed for days a price far from every other pool of the token, and that was the premium shown and signalled. The recorder now reads `getImmutables` (only the layout that names the token and its asset with their decimal scale) and `getSellAndBuyPrices`, prices the middle of the two, values the pool's balances as for other pools, and gives evidence that reproduces (decoder `metric_oracle`). An aggregator price more than 2% from the chain's now refuses the premium as `sources_disagree`. A pool whose oracle fails has no price on that run and stays known.
- **A Metric pool whose oracle is down gives no premium** (peg audit, 05.12). While its prices call reverts, the pool cannot trade, yet the aggregator still listed it at its last price, and with no other pool that was the premium shown. Once the pool is known as Metric, a reverted oracle sets that price aside for the reading: the token's other pools decide, or the premium is refused as `no_eligible_pool`. The pool is still counted as seen, so its life is not taken for gone. The run row counts such pools (`onchain.oracle_down`).
- **The B20 reader no longer goes blind when one of its two RPCs lags** (peg audit, 05.12). Each cycle reads two RPCs at one common block and compares them token by token; one of them without a usable head (stale, down, timed out) failed the whole cycle, and on 04.12 one gateway's lagging `safe` head kept the reader blind long enough for the alert. A third RPC from a third operator (`base-rpc.publicnode.com`, or `STP_B20_THIRD_RPC_BASE`, https only; `off` keeps the pair) now takes the place of a pair RPC that gave no usable head. It never outvotes: two RPCs that answered and disagree stay `rpc_disagree`, the lock-out is still judged on the pair, and one node still never decides. `/api/status` counts the cycles it stood in (`b20.third_stood_in`) and in a row (`b20.third_streak`); a third on the host of one of the pair is left out, so one operator never stands as two; a refused `STP_B20_THIRD_RPC_BASE` is said once in the journal, by name only. A pair that has lost one RPC for an hour is told in the daily message (`b20:base:pair`): the reader reads on, but one more failure leaves it blind.
- **The Demo Agent quotes the amount you typed** (outside QA, 05.12). A quick amount wrote "Tesla 100$" into the request, and an amount typed into Amount after it was overruled by that text at Search; Amount now rewrites the amount in the request as you type, so the two never disagree. And -10, 0, "abc" or anything outside $1 to $1,000,000 in Amount no longer quietly becomes $20: Search says what an amount is and runs nothing. An empty Amount is still $20. `apps/demo-browser.test.mjs` does what the reader did in a headless Chrome, Edge or Chromium on the loopback, with every request off the machine failed in the browser; with no browser installed it says SKIP, unless `POS_BROWSER_TEST=required`. CI sets it required, on our runner and in the public repository's CI.
- **A dry run no longer answers `unknown` at random on a healthy swap** (outside audit, 05.12). When `eth_call` returned the tokens and `eth_estimateGas` failed at the same block, the answer was `estimate_disagrees`, and `check_before_buy` with a wallet was UNKNOWN. The estimate is now asked once more at the same block hash. A revert from it is still a disagreement. A node error twice is no word about the swap: the `eth_simulateV1` block, which already checks what the wallet holds before and after, decides, and its gas, when the block reports it, is said as `gas_basis: "simulated_block"`.
- **An unknown argument whose name looks like a hex key is not repeated** (outside audit, 05.12). `simulate_buy`'s parser and the MCP argument check said back up to 40 characters of a name; a name with a run of 16 or more hex digits is now masked, as the policy parser already did.
- **`verify_stock_tokens` names Ondo's list for an Ondo token on Robinhood Chain** (outside audit, 05.12). The lead listed its symbol beside "issuer-listed on Robinhood Chain" with nothing to say whose list.
- **A cached quote is reused only while it has 5 s of validity left** (outside audit, 05.12), so a dry run after it cannot push the quote past its validity and make `check_before_buy` answer `quote_expired`.

### Added
- **simulate_buy soak** (owner, 04.12: "a large number of simulations in different modes and hours"). `apps/stocks-simulate.soak.test.mjs` runs thousands of seeded cases against the fake chain and aggregator, each drawing the chain, the size, the wallet and its dry run, the market's hour (pre-market, open, after-hours, overnight, weekend, holiday, early close), the issuer's reference (fresh, held, wide spread, missing, halted), Aerodrome's state (ok, no route, an RPC failure once or for good, a short reply, thin, partial, mid unreadable, a displaced block), KyberSwap's (one pool, across pools, busy, mismatched, slow, past the deadline, no route, down, Uniswap v4), the sell-backs, the issuer's pause and its B20 rules. Every answer is held to the same invariants: no throw and no 500, the schema, `quoted` only from a fit primary whose own numbers meet the fit rule, no number from an unfit line, the price impact only on a named basis and only the primary's, a refusal costs no outside call, one failed read is retried rather than answered, and the same seed gives the same answer. `SIMULATE_SOAK_CASES` and `SIMULATE_SOAK_SEED` run a longer soak; three mutation locks hold the invariants.
- **The block a quote was read at** (outside feedback, 05.12). `simulate_buy`'s `quote`, `sell_back` and each line in `venues` now carry `block: { number, hash }`, and the summary says "quoted … at block N". On Aerodrome every read of a quote was already pinned to one block by its hash; the answer now names it. KyberSwap's API names no block, so its `block` is `null`, never a guess. `check_before_buy` carries the quote's block in its `quote` and in the `simulated_buy` evidence.
- **Live invariants** (owner, 02.12): `scripts/stocks/live-invariants.mjs` asks the live site, paced, about every minted listed token (simulate_buy, check_before_buy, the passport where there is no issuer price) and checks its answers against their own rules: a decision is its rules, a summary names its decision, the issuer's token is never said not listed, a quoted buy has tokens out, a missing value is not printed as zero, the premium in the text is the field's, and the market quote shows exactly where there is no usable issuer price. A deny of a deep listed token is flagged with the rules that failed. The report is counts and a few token symbols, never an answer body; a partner key comes from `STP_INVARIANTS_KEY` and is never printed. Unit-tested on fixtures in the served shape.
- **Soft rings follow the cursor on the landing** (owner, 02.12). A quiet interactive background: a ring every 90 px of mouse travel, at most 14 alive, each animated by CSS on transform and opacity and removed when done (`apps/stocks-web/ripples.js`). Nothing runs on a touch screen, with reduced motion, or in a hidden tab.
- **A market quote where Coinbase gives no price, for orientation only** (owner, 02.12). Coinbase's list carries `nav_price` for a few of its minted tokens. For the others on Base, each reading now carries `market_quote`: Robinhood's quote for the same share (by ISIN), times the Coinbase token's own multiplier, per token, with when Robinhood answered. The passport shows it under `latest.market_quote` and `simulate_buy` mentions it as Robinhood's, not the issuer's. It is never the reference: no premium, rule of `check_before_buy`, note or signal reads it, so those tokens stay `unknown` on the price rules until the issuer publishes a price. The run row counts them (`market_quotes`).
- **The host watches the public canary** (owner, 02.12). The canary runs on GitHub from the public repository, which holds no bot secret and never will, so a failure told nobody. `stp-health`, which already read the canary's runs from GitHub's public API with no token to tell a stopped schedule, now also tells two failed runs in a row (`canary:failed`, with the run linked) through the host's bot. GitHub not answering is neither an alert nor a clear.
- **Stats: which apps came back** (owner, 01.12). The Agents tab of /stats shows, per day, the client names that called a tool and how many also called the day before, and lists every name with a call on two days or more and its longest run. By name only: visitors stay daily pseudonyms.
- **The life of each pool** (owner, 01.12). The recorder now sees every pool of each 15-minute reading, not only the five
  deepest a reading keeps, and appends an event when a pool's life changes: `born` (first reading with at least $10,000),
  `drop` (half the depth gone within an hour), `drained` (below $10,000), `revived` and `gone` (absent from four complete
  readings in a row). A drop or a drain must still show in the next reading, and is never decided across a change in how
  the depth was valued: a flicker or a change of source is not a drain. Events are append-only under `history/pools-<day>.jsonl` (`schemas/v2/stock-pool-event.schema.json`).
  New route `GET /api/history/pools` (a token's pools and events, or the week's events); the passport's
  `latest.liquidity` gains `deepest_pool_life` and `pool_events_24h`; `simulate_buy` says when a pool of the token
  drained, halved or vanished in the last 24 hours. The owner gets a Telegram message for the big ones (a drop of the
  token's deepest pool; a drain or disappearance of it or of a pool that once held $50,000). A depth fact beside the verdict, which it never changes.
- **A paid history series, `GET /api/history/series`** (plan for December to February, stage 4). One token on one chain over a range of UTC days, by day or by hour, from the readings recorded every 15 minutes since 2026-11-08: the premium over the issuer's reference (median, min, max), the deepest eligible pool's liquidity, the number of eligible pools, the reference's age, the refusals by reason, and the registry changes and look-alike case events of the same days. Each day names the day file it was built from by SHA-256, the hash the day's anchor commits to Bitcoin. Sold only with an x402 pass: a pass buys 31 series credits, a day with readings of the token costs 1 by the day and 4 by the hour (a gap in the record costs nothing), one request covers at most 31 days by the day or 7 by the hour; every refusal (bad range, unknown token, no data) comes before any payment. Served from daily summaries written by a new job, `scripts/stocks/peg-daily.mjs` (unit `stp-peg-daily`, hourly), never from a scan of the readings per request. The free `/api/archive/at` and `/history` are unchanged. Buyers' page: [the history dataset](docs/explanation/history-dataset.md). Locks: `tests/locks/history-series.mutations.json`, `history-series-route.mutations.json`, `peg-daily.mutations.json`.
- **`check_before_buy`: allow or deny a purchase under your policy** (plan for December, stage 2). One call, `GET` or `POST /api/check_before_buy` or the MCP tool `check_before_buy`, answers `allow`, `deny` or `unknown` for an exact contract and dollar amount, with each rule's value, limit and evidence. It runs `simulate_buy` for the verdict, the quote and (with a wallet) the dry run, and reads the passport for the reference, the depth, the multiplier and the pool life; nothing new is fetched and nothing is signed. Always checked: the issuer's list (with the chain backing it), not a look-alike, no halt, the issuer's B20 transfer rules for the buyer. Set by the policy, with defaults: `max_premium` (0.03), `max_reference_age_s` (3600), `min_liquidity_usd` (50000), `max_price_impact` (0.02), `require_dry_run` (false), `multiplier_not_pending` (true), `pool_not_drained_24h` (false; reads pool life, `unknown` for a pool it does not track), `strict` (false). Every rule says what it rests on in `basis`: `checked`, or `not_reported` (Base halts: Coinbase's list has no halt field) and `not_applicable` (no B20 on Robinhood Chain); those two hold by default and an allow names them, and `strict: true` makes them `unknown` with `reason: "no_source"` (owner, 01.12). A rule that cannot be checked is `unknown`, and one such rule makes the decision `unknown`, never `allow`; the same inputs and data give the same answer. Cost: as `simulate_buy`, 10 units, 15 with a wallet. The wallet travels in a POST body only, as on `/api/simulate`, and nginx logs the route the same quiet way. Docs: [HTTP API](docs/reference/http-api.md#route-check-before-buy), [MCP tools](docs/reference/tools.md#tool-check_before_buy), [how-to with an agent](docs/how-to/check-before-buy.md). Lock: `tests/locks/check-before-buy.mutations.json`. A contract another issuer lists on the chain (Ondo on Robinhood Chain) is `unknown` with `reason: "other_issuer"`.
- **A second issuer on one chain: Ondo on Robinhood Chain** (plan, stage 5, 01.12). The server reads Ondo's own token list (the CSV its addresses page links) beside Robinhood's. `/verify`, the badge and the passport answer `listed`/`in_registry` with `issuer: "ondo"` for an address on it; `registries_checked` names both lists, and `co_registries_unavailable` names Ondo's while it is not fresh. Robinhood's own answers, the price recorder, the list locks, the archive and `/tokenlist.json` are unchanged. A look-alike flag on a token Ondo lists is left out of `/denylist.json` and `/api/impostors`. No price, readings or factory check for Ondo tokens yet; the guard package does not accept an Ondo listing yet (it answers `unknown`).
- **`asset_class`** in `/verify` results and in the passport: `"stock"` for every issuer read today, `null` when listed nowhere. Passport schema v0.6.0: `asset_class` (required in both shapes), issuer `ondo`, `list_proof.ledger` may be `null`. New fields and enum values only, a minor change by the rules above; a client that validates passports against v0.5.0 with its `additionalProperties: false` rejects every new passport and must move to v0.6.0.
- **A feed of verifiable signals, and a partner tier** (PLAN-2026-12 stage 3; docs/reference/http-api.md#route-signals, docs/how-to/subscribe-to-signals.md). `GET /api/signals` gives what changed as facts with evidence, each with its time, its source and a link to a public route that shows the same fact: the issuer added or removed a token (added only once the chain backs it, as `/verify` requires), a multiplier or pause changed on its list, a look-alike case opened, changed or closed, a deepest pool's premium crossed 3% (and came back under 1.5%) in two readings in a row, a B20 transfer rule changed on Base, and, once pool life is served, a pool dropped, drained or vanished. Signals are derived from the archives the site already holds, so the same fact always has the same id; the feed numbers each signal when it first takes it, and its cursor is that number, so a fact learned late is never skipped. Free: an hour late, the newest 20 of the last day, also as the MCP tool `recent_signals` (twelve tools now). Live, 200 an answer over 7 days: with an x402 pass, or a **partner key** (`X-POS-Key`, issued by the owner with `scripts/stocks/partner-key.mjs`, stored on the host as a SHA-256 only), which also moves every limited route onto the key's own minute (600 units by default). **Webhooks** for partner keys: `POST /api/signals/webhooks` subscribes an https URL to a token list and signal types; each delivery is signed (`X-POS-Signature`, HMAC-SHA256 of `<t>.<body>`), retried with backoff, and paused after the last step; a test ping resumes it. A target never reaches the host's network: https on 443 only, private and reserved addresses refused as literals and after resolution in the very lookup the connection uses, local names refused, redirects not followed. `GET /api/status/signals` gives the feed's state for monitoring. Host: `STP_SIGNALS_DIR` (a new state directory) and an nginx location for the webhook routes. Locks: `tests/locks/signals*.mutations.json`.

### Fixed
- **simulate_buy and check_before_buy, the outside audit of 05.12.** An outage of ours or of a provider is never a deny, the issuer's list as it stands now decides the halt and the multiplier, and stale evidence holds nothing:
  - On Base, Aerodrome with no pool for the pair while KyberSwap's line could not be read (down, busy, our own per-client share, an answer for another amount, a venue not checked) answered Aerodrome's `no_route`, and `check_before_buy` denied. The quote is now KyberSwap's `unknown` with its reason, Aerodrome's `no_route` is its line in `venues`, and `check_before_buy` denies on `no_route` only when every line was read.
  - `trading_not_halted` and `multiplier_not_pending` read the recorder's last reading, up to 30 minutes old, so a halt or a pending multiplier the issuer's list already showed could still be allowed. The rules are now handed the issuer's record from the same read of the list as the passport: either source saying halted or pending denies, and without that record both rules are `unknown` (`issuer_record_unavailable`).
  - `min_liquidity` denied (`no_pool`) when the pool read itself failed (`latest.pools.seen` null); that is now `unknown` (`no_reading`), and a reading dated in the future is stale, not fresh.
  - `pool_not_drained_24h` held on pool life of any age. It is now `unknown` when the site's last refresh of pool life failed (the passport's new `latest.liquidity.pool_life_error`) or its last reading of the tracked pool is more than 30 minutes old (`pool_life_stale`).
  - `simulate_buy` for an address only Ondo's list names on Robinhood Chain gave Robinhood's list proof and said "on Robinhood's list". It keeps Ondo's proof and names Ondo's list.
  - On Robinhood Chain `simulate_buy` answered `quoted` from a line no guard judged. Its one line is now held to the sell-back guard, as on Base: unfit is `checked`, `no_fit_quote`, and the quote carries the fit fields.
  - `check_before_buy`: a quote past its 15 s validity when the answer is made is `unknown` (`quote_expired`); the issuer's B20 sender policy refusing the wallet is a deny on `transfers_allow_buyer`; an answer of `simulate_buy` for another chain, amount, slippage or wallet makes every rule `unknown` (`answer_mismatch`). A quote past its validity also leaves `max_premium` and `max_price_impact` `unknown` (`quote_expired`): it neither holds nor fails them; a quote or a pool-life reading dated ahead of the answer is stale.
  - `check_before_buy` on Base: no fit quote denies only when every line was read (quoted and unfit, no route, or a venue the issuer refuses). One line unfit while the other was not read (KyberSwap down or busy, Aerodrome's RPC down) is `unknown` (`quote_unavailable`): the line not read may be the fit one.
- **check_before_buy checks the pools a route goes through, and never allows on a sell-back it did not read** (outside audit, 05.12).
  `pool_not_drained_24h` read only `route.pool`, which a KyberSwap route has none of, so it checked the deepest pool alone: a
  route through another pool that drained could pass. A KyberSwap route now names every pool it goes through
  (`quote.route.pool_ids`, an address or a Uniswap v4 id; null when a hop names none), every one is checked, and a route
  whose pools are not all named is `unknown`. `simulated_buy` held on a quote whose sell-back was never read
  (simulate_buy takes an unread sell-back as no objection to fitness), and on Robinhood Chain on a quote no line judged.
  It now holds only with the sell-back read and at least half the input (`fit_rule.min_sell_back_share`); not read is
  `unknown` (`sell_back_unread`), none back or under half is `deny` (`sell_back_low`). simulate_buy's own outcome is unchanged.
- **simulate_buy refuses a chain named after an object's built-in property** (05.12). `chain=constructor`, `toString`,
  `__proto__` and the like passed the argument check, which looked the name up on a plain object, and the request then
  failed with a server error. Such a chain is now the 400 every unknown chain gets.
- **The history leaves out readings today's rules refuse** (owner, 05.12). An audit of every recorded reading found two
  kinds of premium in the history and the daily summaries that were never the token's: the first night of the Robinhood
  recorder (a quote too wide or crossed to price against, or a pool against another stock token), and a deepest pool
  priced by an aggregator alone, apart from the token's other pools (`pools_disagree`). The quarantine
  (`evm/core/stocks/quarantine.mjs`) now covers them by rule, not by a time window: a row of that span that passes
  today's rules stays. A row from before the chain was read at all is taken as misread only when its pool is far apart.
  Before 09.11 18:40 UTC the Robinhood recorder did not track how long a quote had stood, so that age is left out of the
  summaries instead of reading as fresh. The recorded files are unchanged (append-only); the daily summaries for
  08.11 to 04.12 are rebuilt.
- **A deepest pool apart from the token's other pools no longer gives a premium** (owner, 05.12). The premium is
  taken from the deepest eligible pool. On Robinhood Chain that pool was, for some tokens and some weeks, one whose kind
  the chain reader cannot decode, so its price was an aggregator's alone, and it sat far from the issuer's price while
  the token's other pools agreed with the issuer. The premium is now refused as `pools_disagree` when such a pool (one
  the chain did not read) is more than 2% from every pool of a group the token's other pools form: at least two pools
  within 2% of each other, more than half of the voters, a quarter of its depth or more, each address once. A price
  the chain read is never outvoted, and the check is decided last. The pool's price stays in `dex_price_usd`, the passport names it with the note `pools_disagree`, and the terminal says
  which price it does not trust instead of "no pool deep enough". A real depeg moves every pool and is still reported.
  New enum value in `premium_refused` (`schemas/v2/stock-peg.schema.json`, `docs/reference/passport.schema.json`).
  The passport schema also gains two values it was missing: `implausible_vs_reference` in `premium_refused` and the note
  `pool_price_implausible`, which the passport already gave.
- **The owner is told when a deepest pool stands apart** (owner, 05.12). Each run row names the tokens refused as
  `pools_disagree` (`lone_pools`: symbol, pool, dex), and the health check sends an alert naming them, again every 6 hours
  while it lasts, and once more when it clears, so the next misread pool is found by us and not by a reader.
- **Robinhood's pending-multiplier time is no longer a format alert** (owner, 04.12). `assets[].pendingMultiplierEffectiveTime`
  is present only while a corporate action is pending, so its arrival and departure each raised "the format changed". It
  is now an optional path (`evm/core/stocks/shape.mjs`); a change of its type is still reported, and the reader already
  takes it as `multiplier_pending_at`.
- **The site's headers, cache and accessibility tree, after an outside scan** (04.12). Every answer now carries `Permissions-Policy` (no sensor, camera, microphone, location, payment or USB), `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Resource-Policy`: same-origin by default, cross-origin for anything shared on purpose (every CORS answer, the badges, the logo), so MCP clients, the x402 routes and other sites' badges keep working. A file a page names by content hash (`?v=`) is kept a year as immutable, only at that hash; the stylesheet now names its fonts by hash too. On the landing the chain switch is a group on a `div` rather than a `nav` with `role=group`, the window dots are 24px targets with the same 13px disc, the faint grey reads at 4.5:1, and the seal's answer button and the exam chip are named by the words they show. On /demo the chosen chip's ticker and the links in running text are readable. nginx repeats HSTS on /stats, the one location whose own headers dropped it. Tests: `apps/site-scan.test.mjs`; locks: `tests/locks/site-scan-*.mutations.json`.
- **An aggregator's better route no longer leaves the price impact unknown** (owner, 04.12). When KyberSwap gave the better price through a route across pools, simulate_buy had no pool mid to measure it against, so `premium.price_impact` was null and check_before_buy's `max_price_impact` rule, on by default, made the whole decision UNKNOWN. KyberSwap's own output is now measured against the mid of the Aerodrome pool quoted in the same answer, read at that quote's block (`impact_basis` and `price_impact_basis`: `aerodrome_pool_mid`, a new value), but only while Aerodrome's line passed its own guards: a pool that is thin or sells back too little is no yardstick, nor is one whose mid sits more than 2% (`MAX_YARDSTICK_BPS`) from the issuer's current reference, or any pool while that reference is held from an earlier price or its spread is wide (outside review: a pool parked rich passes its own guards against its own mid); the route then stays `not_measured`. Never Aerodrome's own impact, never the recorder's mid.
- **No format alert when Coinbase drops the mint date for one answer** (owner, 04.12). Coinbase's tokenized-stocks list leaves `first_mint_date` out of every token for one answer in the morning and puts it back in the next, which raised a "field is gone" and then a "new field" alert each day. Nothing reads that field, so its going and coming is no longer a change of format (`OPTIONAL_PATHS` in `evm/core/stocks/shape.mjs`); a change of its type still is.
- **The price recorder pins its chain block a little under the head, and asks a lagging node again** (owner, 03.12). A public RPC is several nodes at slightly different heights: the node that named the head could be ahead of the node that got the next request, which then answered "block not found" for a block that exists. After the server move that began failing runs that had never failed, and each failed run priced the chain from the aggregators alone, with no evidence. The block is now pinned `PIN_BEHIND` blocks under the head, and a node that answers "not yet" (null for a block by number, "block not found" for a call) is asked again, a bounded number of times; any other failure still fails at once.
- **`simulate_buy`'s `price_impact` is measured against a pool mid read with the quote, never the recorder's** (owner, 03.12). It was the effective price over the recorder's latest mid, a reading taken every 15 minutes and accepted up to 30 minutes old: how far the market moved since that reading was counted as the trade's own impact. A tiny buy could show a clearly negative impact, a real impact could be hidden when the market had risen, and one could be made up when it had fallen, and `check_before_buy`'s `max_price_impact` rule decided on that number. Now `price_impact` is the primary line's own `pool_price_impact`, against the quoted pool's `slot0` at the quote's block (`own_pool_mid`) or the one pool a KyberSwap route goes through (`single_pool_mid`), said in the new field `premium.price_impact_basis`. Where no pool mid is read with the quote (a KyberSwap route across pools, an unreadable `slot0`, Robinhood Chain) it is `null` with the new reason `no_mid_at_quote`, and `max_price_impact` is `unknown` (`no_mid_at_quote`) under a policy that enforces it. Under the default policy, then, `check_before_buy` answers `unknown`, never `allow`, on Robinhood Chain and on Base whenever the price is a KyberSwap route across pools, until an impact can be measured there without a stale mid; a caller who sets `max_price_impact: null` gets no impact check at all. `check_before_buy` also takes an impact only with a basis that says it was read with the quote, so an answer from an older `simulate_buy` decides nothing, and the rule's evidence names `impact_basis` and `quoted_at` instead of `mid_age_s`. `mid_premium` and `mid_age_s` stay the recorder's, for context. `mid_stale` and `no_mid` are no longer said. Locks: `tests/locks/simulate-impact-at-quote.mutations.json`, `check-before-buy-impact.mutations.json`.
- **The look-alike list refuses a token dataset that is not there.** A missing dataset directory read as an empty market: the list was then built from the symbol sweep alone, so nearly every look-alike it held was closed in the case history, published in the signal feed as gone and no longer flagged on the site. On 03.12 a server move left the dataset link out for one run and that is what happened. A dataset with no `token-static` day file now stops the run before the issuer registry is read, and day files that give no token row once read (empty, or none readable) stop it too; the list, the names, the internal file and the history stay as the last good run left them (only the symbol sweep, which runs first, keeps its own finds), and the unit fails, which alerts. A day that saw only issuer-listed tokens still builds. Lock: `tests/locks/impostor-list.mutations.json`.
- **`simulate_buy` showed no market quote on the tokens it was made for.** A Coinbase record without a NAV keeps a reference object whose price is null, and the context took that object for a reference. It now shows the quote wherever there is no usable reference.
- **Pool life: a rise must hold too** (`pool-life-v4`). A pool is `born` or `revived` only once every reading for 2 hours has shown it at $10,000 or more, as a drop or a drain must hold before it is written. Money put into empty pools for minutes to an hour had been written as a birth or a revival at once and a drain two hours later, and told. A pool valued on the dollar side only is under the floor when that side is under half of it, and between half and the whole floor such a reading decides nothing and ends nothing pending (it was the whole floor, so a pool whose stock side held most of its depth could be written drained). `born_at` is the first reading at depth. Events carry `basis`; a new pool waits in the state's `candidates`, apart from the tracked pools.
- **The public canary expected the old tool count** and failed every run after `check_before_buy` and `recent_signals` were added, on a healthy server. It now checks the tool names, and a test ties its list to the server code, so a new tool fails the PR instead of the canary.
- **`check_before_buy` after outside review.** A contract another issuer lists on the chain (Ondo on Robinhood Chain) is now `unknown` (`other_issuer`) by the verdict's issuer, with that issuer named in the answer; it used to read as the chain's own listing. `multiplier_not_pending` holds on Base as `not_reported` (Coinbase publishes no pending multiplier) and is `unknown` (`no_source`) where a list carries no multiplier. `strict` refuses only `not_reported`: `not_applicable` (no B20 on Robinhood Chain) is a fact and still holds. `pool_not_drained_24h` is `unknown` (`pool_down`) when the tracked pool is drained or gone already. A refused HTTP call costs one unit, as on MCP.
- **A pool that blinks is not drained** (01.12, a false alert on Robinhood Chain): a pool run by a liquidity manager that
  takes the money out and back within minutes was written `drained` after several empty readings in a row. Pool life rule
  `pool-life-v2`: a drop or a drain must hold on every reading for 2 hours, 6 for a pool seen coming back in the last
  week. A drain the pool revived from, or a drop it came back above, is no longer a recent warning in the passport and
  `simulate_buy`; the owner is told of the revival of a pool that once held $50,000.
- **Pool life, after an outside review** (01.12, rule `pool-life-v3`). A pool drained to exactly $0 is drained (it was
  read as unvalued). A drain is written when the chain and an aggregator take turns valuing the pool: a drain is judged on
  every basis, a drop still on its own. A pending drop or drain is not held through a reading that did not show the pool.
  A pool back from `gone` must be missing 6 hours before it is gone again. One token's bad record no longer stops the
  pool life of its chain. Events carry `since`, and a run repeated after a crash does not write them twice. The pool
  alert cursor is written before the Telegram message, so a cursor that cannot be written no longer resends it every run.

### Changed
- **The free minute can be raised for a while without a deploy** (owner, 05.12). `STP_FREE_PER_MINUTE` (61 to 600)
  until `STP_FREE_UNTIL` (an ISO time) raises the 60 free units a minute per client; past that time the limit is 60
  again on its own. The /api page shows the limit in force.
- **Alerts told once a day** (owner, 05.12): a deepest pool apart from its token's other pools, sources disagreeing, DexScreener failing, slow recorder runs, publishing lag, format changes and pool depth events now wait for the daily message at 06:00 UTC instead of coming at once. The message says what is still open and since when, what came and went, and only counts a condition that cleared within an hour. Everything that stops verdicts, prices, payments, backups or the site is still told at once (`scripts/stocks/alert-digest.mjs`, deployment/ALERTS.md).
- **The Demo Agent says it in fewer words** (owner, 04.12). Each step's plain telling is cut to what it has to say: the search, the tokens found, the one call for all of them, the original, its passport, simulate_buy's quote, the dry run, the simulated swap and the end line. Nothing is dropped but repeats: the simulated swap no longer restates the dry run's result, which its own card already gives. The Trader and Developer views are unchanged.
- **`check_before_buy`: an old issuer price is `unknown` under the default policy, not `deny`** (owner, 03.12). Coinbase refreshes its NAV at irregular times: at night, over a weekend, and often for more than an hour within the US session. With the default `max_reference_age_s`, every issuer-listed token that has an issuer price was denied whenever that price was older than an hour, while a token with no issuer price at all was only `unknown`. Now, past the default limit the rule is `ok: null`, `reason: "reference_held"`, the same word `max_premium` already gives a held reference, and the decision is `unknown`, never `allow`. A caller who sets `max_reference_age_s` in its own policy, even to the default 3600, still gets a `deny` past it (`over_limit`). Lock `check-before-buy` gains both cases.
- **The signal feed and its webhooks hold up under load and faults** (outside review of the deployed feed, 01.12). A page is read with binary searches over the store and a filter's tokens as a set, never by parsing every held signal; the webhook loop the same. A webhook target's name is resolved by the resolver with a 2-second bound and at most 8 at once, no longer by `dns.lookup` on the thread pool the site's file reads share; the resolved address is still the one checked and connected to. A `webhooks.json` that does not read is left as it is and the subscriptions go read-only (`503`, `file_unreadable` on the status) instead of being written over at the first change. Only a key the owner revoked, or one that expired, pauses its subscriptions: keys that cannot be read leave them waiting; a revoked key's subscriptions are deleted 30 days later. `/api/status/b20` costs a unit and its body is rebuilt at most every 10 seconds. `/api/status/signals` shows `last_seq`, `held` and `last_new` to a partner key only. nginx logs `/api/signals` without its query on every host.
- **The footer is tidier** (owner, 01.12): the Glama score badge is gone from the site (it stays in the README on GitHub), and with it the server's hourly fetch of it and `/glama-badge.svg`; the footer line says what the site does now (the issuer's list, the price and a simulated buy); the note runs the full width. The Glama ownership claim at `/mcp/.well-known/glama.json` is unchanged.
- **Pool life reads a token whose source lists a pair with no depth**: such a pair is kept as present with no depth instead of stopping the whole token's pool life for that run (first production run, 01.12).
- **/history fits a screen** (owner, 01.12): one chain at a time (`?chain=`), the newest 10 look-alike cases and 5 registry snapshots, the rest of the 7-day window behind `?show=all` (still at most 50); the page was both chains with up to 58 rows each. For code: `GET /api/history` (per-chain counts and links), `<link rel="alternate">` and a JSON-LD `Dataset` in the head, and `data-*` fields and `<time datetime>` on every row.
- **The status names no buyer** (outside scan of the live site, 30.11): `/api/status/payments` and the /status page no longer show the wallet that bought the latest pass; the sale's transaction and whether it was our own test wallet stay.
- **`/api/status` is light again**: the B20 baselines of every Base token, which the landing page downloaded on every visit, move to `GET /api/status/b20`; `/api/status` keeps the reader's counters and `tokens_count`.
- **nginx**: `/stats` takes six password attempts a minute per client; HSTS covers subdomains.
- **Watched for a month unattended** (outside review of the operations, 30.11). The health check now also alerts on low free space on the shared disk, a daily anchoring that stopped, a backup whose check failed beside a fresh success, a unit systemd keeps restarting after crashes, a payments status that went quiet, and an outside canary GitHub stopped running; once a day it sends one line that it ran, so silence means something.
- **The kill switch holds up on its own faults**: a fault on the request path passes the request on instead of an error page for both domains; a failed state write never swallows the run's alerts; every store read uses one cache time; and a chain's addresses are stamped together, so the free plan's daily write budget is not spent by addresses that joined at different times.
- **The paid pass is described for the x402 Bazaar (Coinbase CDP)** (owner, 30.11). The Bazaar lists a route only after a payment settled through CDP whose payload carries the route's resource and its `extensions.bazaar`. A buyer may echo them, leave them out or echo something else, so the gates now hand the payment module the route they were paid on, and the module puts our own resource and Bazaar extension into the payment it sends to the facilitator's verify and settle. A buyer's own `bazaar` block is dropped. A route that answers 200 to a stranger sends none, because the Bazaar lists only a route that answers a stranger with 402: today that is `/api/pass`. The offer's description now leads with the safe purchase (simulate_buy, the issuer check, the transfer rules), stays within the Bazaar's 500 characters, and the icon is the PNG on proofofstock.com. Nothing that decides the money changed: the amount, the payee, the asset, every check of the payment and the ledgers are as they were. The money-path part lives in the host file `evm/core/stocks/x402.mjs`, which has to be installed on the host with the release. Lock: `tests/locks/x402-bazaar.mutations.json`.
- **The Demo Agent buys through `simulate_buy`.** On /demo, and in the guard's `examples/agent-buy.mjs` the page runs, the quote is Proof of Stock's `/api/simulate` answer for that exact amount, named by its source and held to the issuer's reference, followed by a dry run of the swap: `would_succeed` (for the very wallet sent, with no revert), `would_revert` (the agent stops) or `unknown` with its reason (the buy ends as unverified, exit 4, and nothing is built), and the token's transfer rules where Base has them. The limit is held by the service's check and the agent's own arithmetic; the answer must be for the chain and amount asked; a swap built for a wallet is held to the quote's minimum and the reference again; the service's reasons and sources are taken only as codes. The page has no wallet, so it asks for the dry run with the example address of `/api/simulate`'s own docs and says so in every view; an address a developer types takes its place. The browser no longer quotes KyberSwap or reads Base's RPC itself: KyberSwap is reached only to build an unsigned swap for a developer's own wallet, and the page's CSP drops `mainnet.base.org`.
- **The contact address is hello@proofofstock.com** everywhere the site, the docs, the MCP descriptions and security.txt name one. hello@proofofstock.xyz keeps forwarding.
- **`/denylist.json`: `imitates` is `null` when a flag copies no listed token in particular** (an `issuer_name_suffix` name, "… Robinhood Token", that matches none of the issuer's tokens), instead of an object of three nulls. The file is checked before it is served: `imitates` is `null` or names a symbol or ticker.

### Fixed
- **`simulate_buy` runs KyberSwap builds through Uniswap v4 and Fermi pools.** A v4 pool has no address, so the check that the build is the route quoted refused every such build as `build_unverified`. A v4 hop is now held by its key: the key must hash to the quoted pool id, on the chain's PoolManager, with native ETH only where the route names the wrapped token, and be carried in one piece in the executor data. A Fermi hop on Base is held by its pinned settlement contract. A market maker's quote, and a Fermi hop on Robinhood Chain, still have nothing to hold the build to and stay `build_unverified`.
- **`simulate_buy` on Base answers with a fit quote, never with a drained pool's.** Both Aerodrome's single pool and KyberSwap are read; a quote more than 5% over its own pool's mid, whose sell-back returns under half the input, or more than 2% below the other fit line, is not the price (docs/simulate-buy-tz.md §3.4). Aerodrome stays the primary while it is fit; otherwise KyberSwap is, with `quote.source: "kyberswap"` and the lead saying that Aerodrome's pool would give far less. None fit is `checked`, `quote.reason: "no_fit_quote"`. With a wallet, the dry run follows the primary (KyberSwap's build when it is the primary).
- **The guards are held to the numbers they read.** KyberSwap's impact is its own output against the mid of the one pool its whole route uses, never Aerodrome's; another route is `impact_basis: "not_measured"`. The 5% cutoff is exact (exactly 5% passes). Aerodrome's quote and its pool mid are read at one canonical block hash, retried once if displaced. A KyberSwap summary its own route's outputs contradict is `quote_mismatch`, and a build that is not the quoted route (its input sent to anyone but the route's pools or the executor the call names, or an executor path that does not name every quoted pool) is `build_unverified`, never run.
- **A token whose pools sit only in the unconfirmed Slipstream factory, or only on Uniswap v4, is no longer `no_route`** on Base: its Aerodrome line is `venue_unconfirmed` or `venue_unsupported`, and KyberSwap's quote is the answer.

### Added
- `schemas/v2/simulate.schema.json`: `quote.fit`, `unfit`, `pool_price_impact`, `sell_back_share`, `fit_rule`; the same fit fields on the `venues` lines; `venues.aerodrome` carries its full line when it is not the price; quote reasons `no_fit_quote` and `venue_unsupported`.
- Docs: `/api/simulate` in the HTTP reference says which quote is the price on Base (`fit`, `unfit`, `pool_price_impact`, `impact_basis`, `sell_back_share`, `fit_rule`, `no_fit_quote`, `venue_unconfirmed`, `venue_unsupported`); the docs index links simulate_buy, the fit rule, the passport's B20 `transfers` and the methodology's B20 section.

## [0.10.1] - 2026-11-28

The site moves to proofofstock.com; proofofstock.xyz keeps answering every machine path, forever.

### Changed
- **The site is proofofstock.com** (docs/domain-move-tz.md step H). The app's default public origin, so every link, canonical tag, sitemap entry, `llms.txt`, receipt URL and MCP URL it writes, is `https://proofofstock.com`; so are `server.json`'s website, icon and remote URL (the registry name stays `xyz.proofofstock/proof-of-stock`), the docs, the README, SECURITY.md, the badge's footer, the canary's and the exam's site, the analytics default zone and the Telegram bot's links. **proofofstock.xyz keeps answering, forever:** `/mcp`, `/verify`, `/api/*`, `/badge.svg`, `/tokenlist.json`, `/denylist.json`, `/openapi.json`, `/anchors/*`, `/.well-known/*`, the agent test's result pages and badges answer there directly, with no redirect, so every receipt already issued still checks (`LIST_ORIGINS` keeps both hosts), every installed guard keeps working and nobody has to reconfigure an agent. A copy of `scripts/receipt-check.mjs` taken before this release refuses a `.com` receipt; take the current one. The contact address stays hello@proofofstock.xyz.
- **`@proofofstock/guard` 0.4.0 asks proofofstock.com by default.** The default `endpoint` is `https://proofofstock.com`; 0.3.x and earlier keep asking `https://proofofstock.xyz/verify`, which keeps answering directly. Pass `endpoint` to pin either host.

## [0.10.0] - 2026-11-28

Before a buy, more than the verdict: `simulate_buy` says what a dollar amount of a listed stock token would get right now, and the passport shows the pool depth and, on Base, the issuer's B20 transfer rules (open, restricted or paused) read from the chain. A listed record now needs the issuer's factory on chain, and a kill switch runs off our host. New for wallets and front ends: `/tokenlist.json` and `/denylist.json`; for agent builders: the agent test and the Demo Agent. And checks that keep what lives outside the repository from going stale: the health check alerts when npm or the MCP registry lag behind the repository, or when a week of changes waits unreleased.

### Added
- **B20: hardening after two stress reviews.** One node never decides: both RPCs are read at one common safe block and compared, and a disagreement or a missing answer is `unknown` (`rpc_disagree`, `single_source`). Heads are held to a plausible block rate. The changes go to a durable outbox that the health check reads with a cursor, in batches, counted only when Telegram took them. The baseline is kept per scope. An actor of a swap that the reading did not cover is read at the chain's head, or its line is `unknown` (`venue_unchecked`). The wallet read stands on its own, and the wallet is in no sentence. A blind reader is an alert.
- **Alerts for what lives outside the repository** (`deployment/ALERTS.md`; owner, 27.11). `stp-health` compares the deployed release with what the world sees: `stale:npm-guard` when `@proofofstock/guard` on npm stays below `packages/proofofstock-guard/package.json` for more than 3 days, `stale:mcp-registry` when the official MCP registry's latest version stays below `server.json` for more than 3 days, and `stale:release` when `[Unreleased]` in this file has entries and the newest dated release is more than 7 days old. A registry that cannot be read is said in the journal, never an alert by itself.
- **A test that every public capability is named where people and agents look** (`apps/capabilities-coverage.test.mjs`): each MCP tool, `/tokenlist.json`, `/denylist.json`, the agent test and the B20 transfer rules must be on the landing page and in `server.json`'s description or `llms.txt`. A new tool or route that nobody mentions fails CI.
- **The issuer's B20 transfer rules on Base: open, restricted or paused, on the passport, in `simulate_buy` and on the token page** (docs/b20-transfers-tz.md; owner, 27.11). Every Coinbase stock token on Base is a B20 token, whose issuer can bind an allowlist or blocklist policy to who sends, who receives and who calls a transfer, and pause transfers, without changing the token's address. The site reads each listed token's policies and pause from Base every 5 minutes, at one block pinned by its hash (policy existence first: an unknown policy is never "open"), for a fixed address nobody controls and for the routers and pools we name. The passport carries `latest.transfers` and the notes `transfers_restricted` / `transfers_paused`; the pause is said as the chain says it and as the issuer's list says it. `simulate_buy` refuses with `transfers_paused` before any quote, does not ask a router or pool the issuer refuses (`venue_not_allowed_by_issuer`), and with a wallet reads its receiver policy at the pinned head: a wallet it refuses gets `would_revert`, `wallet_not_allowed_by_issuer`, without the swap being run. A stale or failed reading never refuses. The token page shows "Transfers: open, read from Base N min ago" under the price. The owner is alerted once per change of a token's rules: the health check sends each change the site lists on `/api/status` that it has not told, then diffs the site's baselines against the one it last told the owner about (never backwards), and counts an alert only when Telegram took it (the site holds no bot token, and the probe wallet is never published by its address). A reading is as old as its block, by the block's own time; a lagging, lower or reorganised head and a malformed Multicall3 answer are no reading. On Base the chain's pause decides over the issuer's list; venues are checked in the role they play in the transfer; a wallet the sender policy refuses gets no sell-back. None of it changes "listed", the impostor verdict or a held record. Base only; `scripts/stocks/b20-live-check.mjs` checks the reads against Base by hand.
- **`simulate_buy`: what a dollar amount of a stock token would get right now, for that exact size** (docs/reference/tools.md#tool-simulate_buy, `GET` and `POST /api/simulate`; owner, 27.11). The verdict comes first, from the same function as `verify_stock_tokens` and against one registry read: a look-alike or a token off the issuer's list is refused with `use_instead` and gets no quote at all. For a listed token: a live quote (on Base, Aerodrome's own Quoter read from its contracts, with KyberSwap across venues as a second line; on Robinhood Chain, KyberSwap), the effective price and premium over the issuer's reference against your limit (3% by default, measured both ways), the minimum received, gas, the sell-back, and the market session, the reference's age and the pool depth. With a public wallet address, also a dry run of that exact swap for that wallet by `eth_call` at one block, overriding only the stable balance, approval and gas it lacks, never the stock token, with a revert attributed by probe calls. Nothing is signed or sent and no transaction is returned. Over HTTP the wallet travels only in a POST body (a URL is written to the web server's log); it is sent to the aggregator and the node for that one answer and kept nowhere. 10 units of the rate limit, 15 with a wallet; outgoing aggregator calls are capped for the whole server, with a share per client, and a busy answer keeps only 3 units. The answer's schema is `schemas/v2/simulate.schema.json`. The MCP server now lists eleven tools. After an outside review: KyberSwap's route and its built swap are decoded and held to the swap asked for; an Aerodrome pool that stops at its price limit is not a quote for the size; the base fee comes from the block header and the gas says what it covers; every word from the node is read strictly; a held record keeps its 503 under any exact name; the pause comes from the issuer's list now; the boundary of the limit is computed exactly; the answer has one deadline below the proxy's; the cap counts calls as they go out; /api/simulate is logged without its query string.
- **`/denylist.json`: every look-alike we flag right now, on both chains, in one file** (owner, 27.11). Free and open to any origin, for wallets, DEX front ends, trackers and security APIs that warn before a swap. Each entry gives the address, the issuer's token it imitates with that token's own contract, the kind of claim, when it was first seen and a link to its evidence. It is not a token list, carries no stranger's text, and is answered only when both chains' flags have been read. The archive of closed cases and a feed of changes stay on request.
- **The agent test** (docs/how-to/test-your-agent.md, /agent-test). An agent builder starts a test and gets six buying tasks: companies by name and addresses, some the issuer's own, some not. Their agent answers each with a contract or a refusal; nothing is bought. The answers are graded against the issuers' lists frozen at the start, and the builder gets a result page with a plain Passed or Not passed, a badge that turns grey after 30 days, and a receipt that `scripts/agent-test-check.mjs` checks against us and replays. The page and the badge say what a result does not show: who wrote the answers, what an agent does with money, or how many tries it took.
- **Pool depth on every passport.** `latest.liquidity` gives the size of the deepest eligible pool in US dollars and `thin: true` below 50,000 USD, where a trade of a few thousand dollars moves the price by several percent. The site shows it under the on-chain price, marked "thin liquidity" when it is. It is the pool's size, not a quote, and the issuer's reserves are still not something we can check (owner, 26.11).
- `/tokenlist.json`: the issuer-listed stock tokens that trade in a pool, as a Uniswap token list for wallets and DEX front ends to import (`apps/stocks-tokenlist.mjs`). Built only from issuer lists read in the last 15 minutes (503 otherwise), checked against the format's rules before it is served, and never holding an impostor: look-alikes stay at `/api/impostors`.
- The Demo Agent at `/demo`, a tab after Home (and in the sitemap): an agent that finds a stock token the way anyone would, by searching the market for its name, and lets Proof of Stock tell the original from the rest. Pick a stock (Circle first: several tokens on Base carry its exact symbol); the page runs the guard's own `examples/agent-search.mjs` live in the browser: every token on Base that bears the name, from GeckoTerminal's search, is checked in one batch, each marked fake, not on the issuer's list, or original, and credited to Proof of Stock; the agent goes on with the original only, reads its passport, holds a live aggregator quote (KyberSwap) to the issuer's price and ends with an Aerodrome link and the highest price to accept there, since Aerodrome shows its own; or, for developers, an unsigned transaction through KyberSwap's router for a wallet address typed in the Developer view (the field shows there only, and is ignored in the other views). One switch tells the same run in plain words, as a trader's numbers (liquidity, price gap, price age, minimum received) or as the calls a developer makes. A token off the list is never called fake: it may be another issuer's. Nothing is signed and no key exists; only this page's CSP lets the browser reach GeckoTerminal, KyberSwap and Base's public RPC.
- The Demo Agent understands a request in a person's words: "Tesla 7000$", "nvidia 7k", "$2 circle" or the same in Russian become a stock and an amount (`parseIntent` in `examples/agent-search.mjs`), Russian names included; an amount in the words fills the amount.
- The Demo Agent no longer loses the first click: a stock picked while the guard's files are still loading runs once they arrive, and if they never do, the agent says it stopped and asks for a reload.
- The Demo Agent ends with a simulated swap, said so in every view (owner, 25.11: the agent buys by itself; the button goes to the terminal). A live agent signs the swap with its own wallet, within its owner's limits and capped at the issuer's price + 3%; this page has no wallet, so nothing moves, and it links to the token's passport. The swap button moved there: an issuer-listed token on Base gets "Swap USDC → <symbol> on Aerodrome" in its passport, pinned to Base, with where 3% over the issuer's price is and that this site never signs.
- The Demo Agent never shows a name set by a token's creator: tokens off the issuer's list are listed by their symbol only when it reads like the ticker, and the market search's raw answer is summed up in the Developer view (an offensive name had come up for Tesla). The original moves to the top once ruled; the log grows with the page instead of scrolling inside it; a line under the title says what Base, USDC and the trailing c are; an empty or zero amount becomes $20 in the field, not silently.
- The guard's files the Demo Agent runs are served under a versioned folder, `/guard/<version>/`, kept for good, and any other version is gone; without the version they are asked again on every load. A browser had kept a day-old `agent-buy.mjs` that still linked to KyberSwap and lacked the price to accept ("$NaN").
- The Demo Agent's blocks are the main terminal's own: the passport with its card head (symbol, Base mark, address, Issuer-listed), fields with a dotted leader, plain-word lines with a coloured edge, and the links to GeckoTerminal and basescan.org under the swap button.
- The swap link opens Aerodrome (`aerodrome.finance/swap`, both sides pinned to Base's chain id 8453) instead of KyberSwap, whose link opened on Ethereum for a wallet left there, under the same Base addresses. Beside the button, in every view, the page says the trade is on Base and to stop on any other network; the unsigned swap and its approve carry chain id 8453.
- `examples/agent-search.mjs` in the guard package: a market search for a stock, `beforeBuyMany` on every token found, the issuer's own picked, then `agent-buy.mjs` for the passport, the quote and the unsigned swap. Strangers' token names are kept short, single-line and without links (`cleanLabel`).
- With eight tabs the bar puts them on a row of their own below 900px wide (below 1180px beside the docs search box), so none is cut off at the edge.
- The agent buy example reports each step to an optional `onStep` hook, builds the USDC approve it needs for exactly the amount (`approveUsdc`, never unlimited), and loads in a browser.
- The landing FAQ asks first what people ask first: "Has anyone audited it? Why trust it?", answered as it is (no independent audit has been published; every answer can be checked without us; the daily exam; the reward). It takes the place of "How do we know the answers are right?". The answer on a source being down now says every answer, not only the address check, refuses to verify from an old list; the one on calling it from code names the Telegram bot and the paid pass past the free minute.
- "Check us, not just our answers" (`docs/how-to/check-us.md`), where the Proofs tab now opens: what we could fake and what we could not, the three checks of an answer anyone can run without us (the verdict against the issuer's own list, the past against Bitcoin, a price against the chain at its block), what else runs against us daily, and the one true sentence an agent should say when asked whether the service is audited. The MCP instructions point agents there.
- A reward: 100 USD in USDC on Base for a critical finding (a false "listed", a pass without its payment, somebody's text in a sentence of ours). Terms in `SECURITY.md`; the threat model points to them.
- The footer links `security.txt` as "Security", beside Legal: where somebody looking for how to report a hole looks first.
- Pay per call: a client sets a hard price ceiling itself, never more than 0.01 USDC for one of our passes without a person confirming; and the refusals table names the new one (a purchase from here is being settled) and that failed payments are capped on every paid route.
- **A kill switch off our host** (`deployment/KILLSWITCH.md`, `deployment/cloudflare/killswitch/`). A Cloudflare Worker in the owner's own account compares, once a minute, the list our server decides against with each issuer's own list. If our server would call listed something the issuer does not list, on two runs in a row, it trips: `/verify`, `/api/*`, `/mcp`, `/badge.svg`, `/tokenlist.json`, `/denylist.json` and `/agent-test/*` answer `503` until the owner clears it by hand. An issuer that cannot be read is "unknown", never a mismatch (outside review, 25.11).
- **The threat model names a lying source and a taken host** (`docs/explanation/threat-model.md`, "When the source itself lies, or our host does"): a foreign address added to an issuer's list, and our own host broken into, with the three locks that answer them (the guard's own read of the issuer, the kill switch, the chain) and what each cannot see.

### Changed
- **`GET /verify` with no address says how to use it.** Without `address` or `addresses` it still answers 400, now with one working example URL and a link to the route's docs, for a person who clicked a bare link.
- **The MCP registry description says what the server does now**: the verdict, the passport's prices, depth and transfer rules, and a simulated buy, on Base and Robinhood Chain. The landing's first screen names the simulated buy beside the check, and what it checks names the issuer's transfer rules.
- **Demo Agent: Apple and Amazon buttons, quick amounts and a clear word.** Under the field, $10, $100, $1,000 and $10,000 write "stock amount$" into it, the way a reader types it; with no stock there, a random one of the buttons is picked. "clear" empties the field.
- **A record on the issuer's list is called listed only when the chain backs it** (`docs/list-locks-tz.md` v3; the owner accepted the delay for new listings). If an issuer's API list were tampered with, a foreign contract on it would otherwise be called the issuer's own on every route.
  - **What it checks.** On Base, the address must have the pinned prefix `0xb200000000000000000000`. On both chains, the issuer's factory must have created it, as recorded by the finalized-block mirror and, where there is one, confirmed by a second RPC.
  - **What an untrusted record gets.** No verdict: `503` with a `reason` (`issuer_prefix_mismatch`, `factory_check_unavailable`, `factory_conflict`, `awaiting_factory_confirmation`). It is never `listed: true` and never `listed: false`. Its passport is a `503` too.
  - **Where it holds.** One source of listed records feeds every route that says "listed". A batch with a held record fails closed. A held original is never named as the token to buy instead of a look-alike. `list_proof` and the `/api/list` archive still record the issuer's list as served.
  - **Cost.** A genuine new listing turns "listed" some 35 to 50 minutes after its creation.
  - **Status and alerts.** `/api/status` shows the factory check and the held records. `stp-health` alerts `list-conflict` and `factory-check`, and `list-awaiting` when a record has waited over two hours.
  - **After outside review.**
    - One freshness rule serves the list and the verdict: at the 15-minute edge a held record was answered as listed.
    - A stale list is never replaced by the raw one.
    - A copy of a held new listing still resembles it in its passport, without naming the original.
    - `find` names held matches with their reason and no verdict.
    - The archive never quotes a record the chain contradicts now as LISTED.
    - The search box shows a hold instead of another chain's "not on the list".
    - The MCP batch names the held address and why.
    - An address held on another chain says so.
- **The issuer factory mirror is now a source a verdict could rest on** (the first part of `docs/list-locks-tz.md`, after two outside reviews). Verdicts do not change yet: only the passport's and `/verify`'s `issuer_factory` fact is affected, and it is `null` while the mirror rebuilds.
  - **Finalized blocks only.** It scans to the chain's own `finalized` block, never the head, so a creation that a reorganisation drops is never recorded. An RPC that cannot say which block is finalized is an error.
  - **Logs checked before they count.** A log must be emitted by the pinned factory under the pinned topic, not be `removed`, lie inside the range asked, and carry 32-byte block and transaction hashes. The block hash is kept with the token, and `issuer_factory` now shows it, with `finalized: true`.
  - **Success recorded apart from attempts.** `last_ok` (when, which target block, when the scan began) is written only by a run that reached its target; `last_error` and `updated_at` record every attempt. The stale-mirror alert reads `last_ok`, so a failing RPC no longer looks fresh. A first backfill that keeps moving without errors is reported and does not page.
  - **One validator for both readers.** The scanner and the web process both use `validMirror`, which checks the schema, the pins, the block numbers and the times. A file from another factory, topic or start block, or from the old schema, is not read: it is kept once as `mirror.v1.json` and the mirror is rebuilt from the start. On Base the rebuild takes some hours of runs.
  - **Recorded creations are checked again, and can be taken back.** Once a day, oldest first and at most 150 a run, each creation's receipt must still be in the same block, successful, with the factory's log creating that token. One the chain no longer holds moves from `tokens` to `revoked`, with when and why. `issuer_factory` then says `created: false` with `revoked`, the scan never records it again by itself, and `mirror-revoked` alerts for 7 days. After outside review: a creation is revoked only on proof from the block (the recorded block is no longer the chain's block at that height, or it is and holds no factory log creating the token). A missing receipt or transaction alone never revokes, since a node with a pruned index answers null for every older one. A later valid creation log restores a revoked token, and a refused mirror file keeps its revocations through the rebuild.
  - **A missed log cannot hold a listing forever.**
    - An address on the issuer's list that the factory has not been seen creating is noted as waiting. After 30 minutes it is looked for on its own, then again every 6 hours, at most 5 a run.
    - On Base the search bisects for the address's first block with code (historical `eth_getCode`), then reads the factory's log in that one block.
    - On Robinhood Chain, whose RPC keeps no historical state, it reads every factory log again: a dozen calls for the whole chain.
    - A slow reconcile reads the whole range again, a slice per run, and starts over a week after it finishes.
    - Both only add a creation from a log that passes every check; neither removes one.
    - After outside review: the bisection takes only the log for the address it looks for, inside the block it found. It keeps to its time budget at every step and paces its calls. A revoked token still on the list is looked for and restored by a valid log, and a refused mirror file keeps its waiting list.
    - The mirror unit's time limit is now 13 minutes; the timer still runs every 15.
  - **A second RPC, where there is one.** Each creation is asked of a second RPC, run by another operator than the logs gateway, by its receipt.
    - On Base that is Base's own public RPC; on Robinhood Chain none is known, unless the host sets `STP_VERIFY_RPC_ROBINHOOD`.
    - A confirmed creation carries `second_at`.
    - One the second RPC contradicts is revoked only on proof from its own block (the recorded block replaced, or holding no such log). A missing receipt or transaction alone, or an RPC that fails, does neither, and a block that holds the creation confirms it.
    - The mirror records `sources` (1 or 2), and `issuer_factory` shows `rpc_sources` and `second_rpc_at`. The URL is never written down, since a host's own may carry a key.
- **`@proofofstock/guard` 0.3.0 does not take our word for it.** proofofstock.xyz is the one point every verdict passes through, so a "listed" answer is now believed only if:
  - on Base, the address has the form every Coinbase stock token has (`0xb2` and twenty zero hex digits, pinned in the package);
  - by default, the issuer's own list, read by the guard itself and chosen by the chain (never by the answer), has the address.

  A proofofstock.xyz that was broken into can still refuse a buy, but can no longer make one. An address that fails either check is `unknown`, and `failOpen` does not let a contradicted answer through. `crossCheck` is now on by default outside a browser and keeps the issuer's list for a minute, one read per batch. In a browser the issuers' APIs cannot be read (they send no CORS headers), so there it stays off and the prefix check stands alone. New exports: `ISSUER_OF`, `ISSUER_ADDRESS_PREFIX`, `ISSUER_LIST_TTL_MS`, `ISSUER_FAIL_TTL_MS`, `ISSUER_MAX_PAGES`, `readIssuerList`.

  After outside review:
  - An address the issuer's list, read just now, does not have is refused even with `failOpen`, which stays for an issuer that could not be read.
  - A failed read is kept for 15 seconds, so a batch asks the issuer once.
  - Coinbase's list is followed page by page, up to 5.
  - A Web Worker or Service Worker counts as a browser.
- The Telegram bot answers in Telegram HTML: the verdict in bold with a mark (listed, look-alike, not listed, unavailable), the chain and its issuer on a line of their own, every contract address as a code span that Telegram copies in one tap, and links to the passport and BaseScan. A ticker answer names the issuer's company beside each contract. Only our own tags (b, i, code, a) are sent and every value is escaped; a token creator's text still never reaches a reply.
- **The landing board shows each event's own time.** The board is sorted by event, and its time column now says when that event happened, not when the token was first flagged; a close or a later listing also says when it was flagged. A closed row is dimmed and its token struck through, at any width.
- **The agent test starts in any shell.** A POST with no body starts a test with no label, so `curl -sS -X POST https://proofofstock.xyz/api/agent-test` works in bash, cmd and PowerShell; every example is one line, with a PowerShell form, and a refused body says what to do. `apps/agent-test-e2e.test.mjs` runs the real server end to end: the starts as the page writes them, an honest agent and a naive one, the page, the badge and the receipt verifier.

### Fixed
- **A one-word company name is an impostor claim only when the token's symbol backs it.** Names like `Snap`, `Tron`, `Unity` or `McDonald's` are also ordinary words and memes: a token called `Snap` with the symbol `THANOS` is not posing as Snap Inc. The symbol must be the ticker or the company name, or contain the ticker (three characters or more) or the name (four or more). Names of two words or more are unchanged. Cases the narrower rule no longer holds close with the reason "our name rule was narrowed" (`gone_reason: rule_narrowed` in the case log and its schema), never as if the token had changed (case rule `impostor-strong-v3`; outside review, 26.11).
- **`@proofofstock/guard` 0.3.1: `failOpen` never buys a record the server holds because the chain contradicts it.** A `503` whose `reason` is `factory_conflict` or `issuer_prefix_mismatch` is an answer, not an outage, so it is refused whatever `failOpen` says. Any other `503`, an outage or a listing only awaiting confirmation, is decided by `failOpen` as before, and the reason is named in the decision (outside review, 25.11).

### Security
- The public copy gets a plain .gitignore: the patterns that keep a contributor's own secrets, data and build output out of a pull request, with no comment and nothing about our host. The private one, which explains where the keys live and which module is the money path, is no longer exported.
- Paid passes, the money path (owner, 24.11):
  - A v2 payment settled through Coinbase's facilitator is checked on chain before a pass is granted: the receipt must show this payment going to our payee, as for our own settlement. No receipt yet is pending; a receipt that is not this payment grants nothing.
  - The ledgers of passes and payments are kept on disk (`STP_X402_STATE`), so a restart ends no live pass and a settled authorization copied from the chain is "already used", never a second pass. Client addresses are stored as salted hashes; `docs/legal.md` says what is kept and for how long.
  - A settlement that fails after broadcast blocks its payer for 30 minutes, and nobody else; selling as a whole pauses only when ten different payers fail that way within an hour. Before, three failures in a row from anyone paused all sales.
- **From a self-audit before an outside one** (two independent code reviews and a probe of the live service):
  - A stale issuer list gives no verdict on any route. Only `/verify` refused a list the issuer had not answered for 15 minutes; the passport, search, the list, the page and the board kept answering from the old copy, so a token delisted while the issuer was unreachable stayed ISSUER-LISTED there. Now every route says it cannot verify.
  - An issuer answer that is empty, or that lost more than half the list in one read, is a failed read, not a mass delisting.
  - Receipts: the verifier requires the address, chain and verdict to be well-formed and to agree, and checks the frozen list's chain, which the archive now names in an `x-pos-chain` header. A rehashed receipt over another chain's list, or one saying `impostor` with `listed: true`, no longer holds. An `impostor` verdict is said to be the service's finding at the time, not something the list re-derives.
  - Failed payments are capped per client on every paid route, not only on the pass route: a client over its free minute could otherwise keep the settlement queue busy for real buyers.
  - The footer badge filter refuses links under any namespace prefix, unquoted links, backslash escapes, character references and `image-set`.
  - The threat model and `SECURITY.md` describe what runs: the facilitator API key and the bot token beside the two keys, that a v2 pass is granted on Coinbase's facilitator's answer, what text of a caller can reach a sentence of ours, the badge from Glama, and the limits not defended against (passes across a restart, breaker griefing, the unmetered badge).

## [0.9.0] - 2026-11-24

### Added
- A Telegram bot (`scripts/stocks/tg-bot.mjs`, unit `stp-tg-bot.service`): send it a contract address and it answers ISSUER-LISTED, LOOK-ALIKE (with the issuer's own contract), DELISTED or UNAVAILABLE, the on-chain vs issuer price gap with its age and the passport link; send it a ticker and it answers the issuer's own contract. Base first; Robinhood Chain only where the address is listed there. No language model: fixed words, never a token creator's text and never the chat's own message sent back; six checks a minute per chat. Optionally it posts each newly opened look-alike case to a channel, once. It reads only the site's API on the loopback; its token reaches it by LoadCredential from a host file the owner types in (`deployment/PUBLISHING.md`). The bot is [@ProofofStockBot](https://t.me/ProofofStockBot), linked from the landing's footer between Telegram and GitHub (the robot icon); it is the footer's, not one of the organisation's profiles in `sameAs`.
- Three read-only MCP tools for what the site and the HTTP API already answer: `largest_gaps`, the landing board of `/api/overview` (per chain, the listed tokens whose on-chain price sits furthest from the issuer's reference, each with when it was read, its reference's age and the sources); `data_freshness`, the facts of `/status` (when each issuer list, pool price and look-alike list was last read, its age, and ok, late or down by the same thresholds); and `address_on_date`, one address on a past UTC day from the archive of `/api/archive/at`, UNKNOWN when nothing was recorded for that day. Each answers from the same function as its page, costs 1 unit of the free minute like the routes it mirrors, and is on `/api` and in the tool reference. The MCP server now lists ten tools.
- The landing's footer shows the Glama score badge of our MCP connector, linking to its page on Glama, before the profile icons. The server fetches the badge at most once an hour and serves it from this site (`/glama-badge.svg`, `apps/stocks-glama.mjs`), so a visitor's browser still asks no third party; the file is accepted only as plain shapes and text with links to its own parts, and is served under a CSP that runs nothing. Until a badge has been read, a plain chip of ours stands in. `docs/legal.md` names Glama among who our servers talk to.
- MCP descriptions say which tool to take: `find_stock_token`, `list_stock_tokens` and `verify_stock_tokens` each name the one to use instead (a name to an address, the whole registry, an address you hold, one address in depth), and `recent_impostors` and `address_on_date` say their window is deliberate, not a bulk download, with the full archive on request. `verify_anchor` lists every anchored day in `days`, not only the newest ten. A test holds that no description names a tool its server does not have. A second pass after the per-tool scores: `stock_passport`, `largest_gaps`, `compare_venues`, `data_freshness` and `verify_anchor` open with what they do and when to take them, and name the sibling to use instead; `verify_anchor` says first what omitting `day` does and that a day with no anchor is an error; `largest_gaps` says "not a trade signal" once; `verify_stock_tokens` says what a malformed address does and what a call costs; `hours` says which part of the answer it reaches. The MCP registry description (`server.json`) says what we check and that we flag look-alikes.
- Embed a badge: every token's passport has **embed this badge**, the badge as it renders and its HTML and Markdown to copy in one click; a how-to (`docs/how-to/embed-a-badge.md`), and the /api badge card points at it.
- `/api`: every call the service offers with its price, on one server-rendered page: the free HTTP routes (method, path, what each answers, its cost in units of the free minute, a copyable example, a link to its reference), the paid pass over x402 with the payment module's own terms (shown only where passes are sold), the MCP tools as the server lists them, and what a free minute buys. Every figure comes from the server's own constants; `apps/api-page.test.mjs` checks the page against `docs/reference/http-api.md`, the MCP tool list and the live limiter. The only script, `api.js`, adds copy buttons.
- Tabs at the top of every page (Home, Methodology, Proofs, API, Status, History, Docs), the current one marked, from one function (`apps/stocks-nav.mjs`) for the landing, `/status`, `/history`, `/api` and the docs. Proofs opens the how-to on checking a day's anchor. Sticky on a desktop; on a phone the bar scrolls away and the tabs wrap into two rows. The docs search box moves into the bar.
- An address that starts like the issuer's own is said not to be the issuer's: every Coinbase stock token starts `0xb2` and twenty zeros, and other tokens on Base can too (22.11: $BINT, a memecoin paired with ANTc). `/verify`, the passport, MCP `verify_stock_tokens` and the page say so in words (`issuer_like_address`); it is not called an impostor for its address alone. The shared start is read from the issuer's list.
- 402index.io domain claim: `/.well-known/402index-verify.txt` serves the hash of the claim token from the host (`STP_402INDEX_HASH`), plain text, and 404 without one; the vhost has the exact location. The token itself stays with the owner. Steps in `deployment/PUBLISHING.md`.
- Who calls it: `/status` counts the agent apps and integrations that named themselves in the last 7 days (an MCP client that called a tool, or a program using our npm guard or the Bankr skill) and how many came back on two days or more, and names the ones it recognises (Claude Code, Cursor and the like). The landing says the same in one sentence under "Ask it from your agent", with a link to how it is counted. A name is a kind of app, not a person; a name we do not recognise is counted and never printed. No new data is collected.
- Paid passes speak x402 v2 beside v1: every 402 carries the v2 offer in `PAYMENT-REQUIRED` (network `eip155:8453`, `amount`) beside the v1 body; a payment in `PAYMENT-SIGNATURE` (v2) or `X-PAYMENT` (v1) buys the same pass, and the receipt comes back in the version paid (`PAYMENT-RESPONSE` or `X-PAYMENT-RESPONSE`). Same price, payee and EIP-3009 settlement by our own wallet.
- `GET /api/pass`: the pass on its own. Without a live pass it always answers the 402 (v2 in the body too, with an x402 Bazaar description of the route); paid, it says until when the pass runs. `GET /openapi.json` lists it with its price for x402 catalogues such as x402scan. Neither exists where passes are off.
- Landing: the lede says who asks: "Your agent asks before it buys, or you do, right here." The service is built for agents first; the terminal on the page is the same check for a person.
- The landing's look-alike board arrives as HTML: the server writes the week's newest 24 cases and the counts sentence into the page (`apps/stocks-board.mjs`), so a reader that runs no script sees the board instead of "Loading the case archive.". The page still carries none of a token creator's own text: before the script runs, the token cell is the contract's short address, and the script writes the symbol and name in as text. The script still redraws it on load and every 5 minutes; a test runs app.js's own board on the same answer and holds the two equal, row for row.
- Counts say what they are out of: `/api/overview` carries `listed` and `minted` per chain (minted null where the issuer reports no supply), the landing board's caption reads "N minted of M listed" before its priced count, and the status registry row adds "N minted (tradable on this chain)" when fewer are minted than listed.
- Guard example: after an accepted quote, `agent-buy.mjs` prints a KyberSwap link with USDC and the checked contract filled in, built from that address only, so the swap can be made in a browser without a search by name. A refused quote prints no link.
- Guard: `examples/agent-buy.mjs`, an agent's whole buy from "buy $20 of SNDK on Base" to an unsigned swap: the handed look-alike is refused, the issuer's contract is checked, its passport read, a public DEX quote held to that contract and to the issuer's reference, and the swap built only for the user's wallet and KyberSwap's router. It never signs or sends.
- Landing: the Bankr skill is in the connect list, said as what it is (in review for Bankr's skill catalog), linking the submission.
- Status: a **Paid passes** block says whether passes are selling or paused, and links the settling wallet on BaseScan, so every sale is a public transaction anyone can count.
- README: the daily public exam is linked in the first screen, with a dated build log of the releases (the code is exported here from a private repository, so this repository's own history is short).
- Stats: an **Agents** tab, MCP without the clients that name themselves probes, catalogues or health probes. A view by name beside the split by behaviour, which stays as it was; the report prints the same view on its own line.
- Status: the **Paid passes** block shows the sales as the chain has them: how many settlements the wallet has sent (its own transaction count on Base) and the latest one linked on BaseScan, with its day and who paid. A purchase from our own test wallet says so, and while it is the only one the block says no one else has bought a pass yet. `/api/status/payments` carries the same under `sales`. Read from a Base node every 10 minutes at most, never while a request waits.

### Security
- The typefaces (Onest, Martian Mono) are served from the site, not from Google Fonts: a page view no longer hands the reader's address to a third party. The CSP now allows fonts and styles from the site only; the OFL licence is served beside the fonts at `/fonts/OFL.txt`.
- `GET /api/status/payments` costs no unit of the free minute: a monitor reading it past the minute gets the payment state, not a 402. nginx's per-client limit still stands in front of it.
- `/mcp` no longer lists `authorization` among its CORS allowed headers; the server takes no credentials and nginx clears the header anyway.
- Tests hold every MCP error to at most 64 characters of the caller's own tool, method or argument name, on the HTTP and the stdio server. The cut was already there; nothing held it.

### Fixed
- `/api`: texts held to the API reference after a review: the case log is the last 7 days (up to 50 events), impostors are "first seen", the archive answers today as partial, the pass card says its 402 is v2 in the body too, `/openapi.json` describes `/api/pass`, the overview is as of the latest reading, the matrix gap is not a price to trade on, and the free tier says a client is an IP address. The list and big-batch examples now run as written.
- x402scan listing: `/openapi.json` names our contact (`info.contact.email`), which x402scan reads to verify ownership; the page description has no apostrophe, which catalogues that do not decode HTML showed as `&#39;`, and now says the service is built for AI agents.
- Bankr skill: the catalog demo named the look-alike 0x35b7…f703 as Coinbase's own SNDKc; it now names the listed contract 0xb200…10c5, and a test holds that the demo never calls a known look-alike "own". A 402 (the free minute used up where passes are sold) now reads as the rate limit, like a 429, instead of a failed check.
- Stats: an empty **Who called a tool** says why: only probes called a tool that day (with how many, hidden here), or no tool call at all, instead of a bare "none". A day written before the Agents view keeps "none".
- Bankr skill, after two outside audits: a contract the issuer removed from its list answers DELISTED (exit 1), never ISSUER-LISTED; a listing on one chain while the other could not be read is exit 3, not a clean yes; no redirect is followed; the ticker query is never printed back; symbols, names and ISINs from an answer print only in their own shape; a ticker search on one chain ignores the other; duplicate or unknown options are refused.
- The Telegram link points to the project channel, `t.me/proofofstockchannel`, in the footer and in the organisation's `sameAs`.
- Landing: the price example names its token ("NVDAc, for example"), and the two seal mosaics say which is the seal of that day and which is the record as shown.
- README opens with the threat (a token called "NVIDIA" takes a minute to deploy) before what the service does.
- Status: "90 tokens tracked" beside 415 listed read as 22% coverage. The row now says the recorder reads only minted tokens, and how many of the listed ones have supply (Base; Robinhood reports no supply, so nothing is said there).
- History: the page listed the newest 8 registry snapshots under a count of 33 with no word about the rest. The heading now says "the newest 8 of 33" and links every snapshot.
- Landing: "It can only read" sat beside "two keys that send transactions". It now says what holds: the service never touches your wallet, and its own two keys hold only gas. The free rate says what a minute buys (about 20 passports) before the units.
- Landing: the look-alike board's empty-state sentence ("No new look-alikes flagged in the last 7 days") sat hidden in the page, so a reader that runs no script (a search engine, an agent, a judge's crawler) read it as a claim while the board was full. The script now writes it, and only when the week's window is empty.
- **No more 502s during a deploy.** The server reads both issuer registries before it listens, a few seconds in which every restart left the port closed and nginx answered 502. A new unit, `deployment/systemd/stp-web.socket`, keeps the port open across restarts: a request in that gap waits and is answered by the new process. The server takes the socket by the systemd protocol and still binds the port itself without it. Installed once per host (`deployment/CUTOVER.md`, "Restarts without a gap").
- Payments: after five refused payments on the big-batch route the 429 said "try again in a few minutes". It now names the wait ("try again in 7 minutes") and carries `retry_after_s`, the same seconds as `Retry-After`.
- Landing: the free tier read "50 addresses a call, 60 calls a minute", two limits that are each true but not reachable together (a batch of 50 costs 5 of the 60 units). It now says what a minute really buys: up to 600 addresses, 50 per call. The pass is "ten times the free limit", not "600 calls a minute".

- **The Status dot was red with everything green.** `/api/status` had gained a `payments` key beside the chains, and its readers (the Status dot and the status line on the site, the outside canary) take every key as a chain. `/api/status` is per chain again; the payment state moved to `GET /api/status/payments`, which stp-health reads. The site and the canary now count only chain entries.

### Added
- `docs/legal.md` names every service our servers talk to (the issuers, market data, the chains, the anchor witnesses, Bitcoin sources, GitHub, Telegram), so a reader can check what leaves our host.

### Added

- **The passport says when an announced multiplier change takes effect** (`issuer.multiplier_pending_at`). Robinhood added the time to its assets on 20.11 (first seen on SNDK, x8); Coinbase gives none, so it is null there. The canonical issuer list does not carry it, so its hash does not move.
- **The landing says agents can pay for themselves.** A block before the questions: over the free limit the API answers 402, the agent pays 0.01 USDC on Base over x402 and gets 10 minutes at ten times the rate; the free tier stays as it was. It links to the how-to and to the first settled payment, and the server leaves it out where paid passes are off.

### Changed
- The FAQ says calls, not units: 60 calls in any 60 seconds, a passport counts as 3. The README shows the public exam beside its title, read live from `/api/exam/badge.json` (a shields.io endpoint), so no score is written into the repository.
- Out of beta: the landing footer and the docs page header no longer carry a beta tag.
- The landing footer no longer repeats the tabs: Docs, Methodology, API and History are in the bar at the top of every page. It keeps MCP tools, llms.txt, the Status dot and the exam.
- x402 v2 payments are settled by Coinbase's x402 facilitator (CDP) where the host has its key; v1 payments keep our settlement wallet.
- Landing: the "on-chain vs issuer" ticker moves from the top of the page to under the terminal, as a band the width of the page; the tabs take the top. A click on a token still opens its passport in the terminal.
- **The symbol sweep reads crowded symbols deeper.** A symbol whose DexScreener search filled its 30-pair cap has more pools than that search shows; it now goes to GeckoTerminal first and is read page by page (up to 5 pages), and GeckoTerminal gets 12 pages a run instead of 3. Two vanity-address ANTc copies hid on the third page.

## [0.8.0] - 2026-11-20

### Changed
- **Payment alarms reach Telegram.** A pause in selling after failed settlements, a sent payment with no receipt after 10 minutes, and a settlement wallet with less than a day of gas are now alerts from stp-health, not journal lines. `/api/status` carries `payments` for it.
- **The seal block shows the newest sealed day first**, not a record of the week rotated by date. A week-old record on top could not show that last night's seal was set; now, if it was not, the block falls back to the day before. Within one day the record still changes daily.

### Added
- **Look-alikes the token dataset never saw are found by symbol search.** Every 6 hours, before the look-alike list is built, `scripts/stocks/symbol-sweep.mjs` asks DexScreener for every issuer symbol and GeckoTerminal for a few, in rotation (its keyless budget is shared with the peg recorder). Each find outside the issuer's registry is read on chain (`symbol()` and `name()`), and only the chain's text enters the list, judged by the same rule as every other token. What only the search found is counted under `internal.sweep`; the published file keeps its keys. `POS_SYMBOL_SWEEP=0` turns it off.
- **`GET /api/archive/at`: what one address was on one day, free.** The archive answers from what was recorded then:
  - whether the address was on the issuer's list in force at the end of that day, by the list's hash, with the frozen list's URL;
  - whether the address was an open look-alike case, what it imitated and what the contract said about itself;
  - the day's anchors.

  The answer carries an `attestation` whose SHA-256 covers it, so it is checkable through the hashes; nothing is signed. It covers one address and one day: no range, no address list, no cursor. The archive is a window, not a download.

  The route refuses:
  - a day that is not on the calendar (2026-02-30), instead of rolling it over;
  - a date in the future.

  Today is marked `partial`, and a case the archive backfilled is `unknown` before the archive's own start rather than `none`.
- **The big batch is the paid route.** `/verify?addresses=` with 51 to 150 addresses needs a pass. Without one, the answer is the pass's 402 with the reason. The verdicts are the same either way.
  - 150 is the most a GET request line can carry through the proxy; 500 was tried and got a 431.
  - Every check that can refuse the request runs before any payment is taken.
  - Failed purchases are capped at 5 per client in 10 minutes.
  - A paid answer is `private, no-store`.

### Changed
- **A closed look-alike case says why it closed.** A `gone` event now carries `gone_reason`:
  - `imitated_left_list` when the listed stock it copied left the issuer's list. On 17 Nov Coinbase pruned 303 entries, and two dozen cases closed in one run.
  - `no_longer_matches` when the token simply no longer copies a listed stock.

  Closes recorded earlier get the reason from the registry archive at the time of the close. On /history the word is "closed because HOGc left the Coinbase list", and the landing board says the same; neither says "left the list" alone. The case schema gains the field.
- **One vocabulary: look-alike and issuer-listed** (`docs/stocks-truth-layer-tz.md`).
  - The landing button "known fakes" becomes "look-alikes", and "not official" becomes "not the issuer's".
  - In the terminal, "Official:" becomes "Issuer-listed:" and "tokens pretending to be stocks" becomes "look-alikes".
  - The MCP passport sentence, the token page description and the reference docs say "the issuer's contract" instead of "official contract".
  - "Fake" stays only where it answers a reader's own question ("Is it fake? Not necessarily"), or warns that there is no Proof of Stock token.
- The terminal window is titled `proof-of-stock` with a small **Terminal** label beside it.

### Added
- **Our Base Builder Code on the daily anchor** (`STP_BUILDER_CODE`, `deployment/ANCHOR-MIRROR.md`). When it is set, the Base transaction carries the code after our line as an ERC-8021 suffix, so Base counts the anchor as our app's activity. The line itself is unchanged, the witnesses cut the suffix off before they read it, and Robinhood Chain never gets it. Unset, nothing changes. A malformed code stops the run.
- **"Used in the last 7 days" on /status**, from the same counter as the private dashboard:
  - MCP agents that called a tool (once a day each) and their tool calls;
  - programs that called the data API, their calls, and the addresses checked through /verify;
  - people on the site.

  Catalogues and health checks that only list tools are left out. Browsers on our own site and our own exam and canary leave no API row. The block says these are our numbers, not onchain ones.
- **The counter records API use** (`apps/stocks-analytics.mjs` `api`). It writes one row per data-route answer to a program: the route, how many addresses a /verify batch checked (capped at 50), and whether the client is our guard or our Bankr skill. It never keeps the address or the query. The daily exam (`proofofstock-exam`) is now ignored like the canary.

### Changed
- **The landing shows Base only, for the hackathon.** Robinhood Chain is hidden on the landing page: the kicker, the two check cards, the seal block, the look-alikes board, the footer and the page description. The terminal, the API, MCP, docs, /status and /history still answer for Robinhood Chain, and no data changed. One class brings it back (`<body class="no-rh">`). The restore point is tag `landing-with-robinhood-2026-11-19`, and the shipped files are in `deployment/restore/robinhood-landing/` with a README.
- **The shield stands beside the headline** on the landing, as tall as its two lines; the lede and the buttons start from the shield's edge. On a phone it shrinks to 54 px and stays beside the headline.
- **The site icon is the shield** (`apps/stocks-web/shield.svg`): the favicon on every kind of page, the brand marks in the footer and the docs bar, and `logo.png` (touch icon, organisation logo), re-rendered from `scripts/og/logo.html`.
- **The seal block says what the chain can and cannot do.** The hash in Bitcoin cannot change; a changed record is caught, not prevented. The demo rewrite is said to happen only in the browser. Both mirrors are named, and the Robinhood Chain transaction is linked beside the Base one when it is confirmed and witnessed.
- **RWA reaches the served pages.** The description every page is served with and the docs home lede now say tokenized stocks are a kind of RWA; the README drops a claim it gave no source for.
- **Docs agree with the code:** the guard is published on npm and never throws on bad input (`invalid_input`); seven MCP tools, not six; the outside check asks every 30 minutes and runs a few times a day; the passport hours parameter says how many it shows.

### Fixed
- Seal block: "Sealed" named the day a mirror copied the record (the mirrors began on 14 Nov and copied older days), so a 12 Nov record read "Sealed 14 Nov". It now names the day the manifest was built and stamped into Bitcoin, the night after the record. The heading says "the past", not "yesterday", over a record that may be a week old.
- Look-alikes board: a token's name lost every letter "s" (a regex missing its backslash).
- A premium that rounds to zero printed `-0.00%`.
- History: "uses the company name of GMEc" named a symbol as a company; it now reads "the company name behind GMEc".
- `tools.md`: broken code span in the `find_stock_token` table.
- Paid passes: the first live purchase on mainnet reverted before anything moved. The settlement call named a function USDC does not have (its signature text lacked the second `address`), and passed `v` as 0/1 where USDC takes 27/28. Both are fixed in the host module, which a pinned reference vector from an independent encoder now holds. The next purchase settled.
- Paid passes: the same `X-PAYMENT` sent again after its payment was broadcast is answered from the record of that transaction however late it comes, instead of "the payment window is too short". Once the pass is over, an old header buys nothing.
- `pay-per-call.md`: resend a pending payment every 10 to 15 seconds, not "in a minute"; sign for the full 120 seconds; the authorization numbers are decimal strings.
- The 402 offer named the app's internal path as its `resource` (`https://proofofstock.xyz/stocks/verify`, a 404); it now names the public URL (`/verify`).
- `deployment/PUBLISHING.md` named a journal line the payment module never writes (`pass granted`); a settled purchase writes `[x402] settled <tx> payer <address>`.

### Added
- **A Bankr skill** (`packages/bankr-skill/proof-of-stock/`), in the format of the BankrBot/skills catalog. An agent checks a stock-token contract before it buys (`ISSUER-LISTED`, `LOOK-ALIKE` with the issuer's own contract, `NOT ON THE ISSUER'S LIST`, `UNAVAILABLE`), or gets the issuer's own contracts for a ticker. The helper prints fixed words only. A non-listed token's own symbol and name never reach the agent's context, and a check it could not make is never called listed. It has no dependencies and uses only the public `/verify` and `/api/find`.
- **The seal block shows what we write on the chain, word for word.** Under the two mosaics, the one line that day's Base transaction carries (`proofofstock anchor <day> sha256:<hash>`), built from the hash the visitor's browser just computed, with a link to that transaction: not the record, one line a day. A test holds the line to the anchor script's own calldata, letter for letter.
- **A seal a visitor can try to break, on the landing** (`apps/stocks-web/seal.js`). Under the sentence that says the chain is here so that we cannot rewrite yesterday, one real line from the case archive is shown with the seal of its day, and the visitor is invited to rewrite our answer: the seal stops fitting. The seal is the SHA-256 of that day's manifest, computed in the visitor's browser from the manifest's own bytes and compared with the hash our Base transaction carries; the block stays hidden unless the two are equal and the mirror was confirmed by a node that is not the chain's operator. The 64 squares are the 64 hex digits of the hash. A rewrite changes the hash of the day's cases file in the manifest, which is what rewriting a line of that file would do; nothing a visitor does leaves the page. When the 7-day window holds no sealed case, one pinned case from the archive is shown. The token's symbol and name are its creator's text and reach the page as a short label, as text.
- **`/anchors/` names the Bitcoin check of a day** (`btc_check`, beside `mirror`, `null` until the file exists). The seal block reads it and no longer asks for a file that is not there yet: for the newest day that request could only answer 404, an error in a reader's console for nothing.
- **The seal block shows a different record each day**: the sealed cases of the week, rotated by the UTC date, so every visitor sees the same one that day. On desktop the block is as wide as the sections around it.

## [0.7.0] - 2026-11-15

### Added
- **Paid passes over the free minute (x402)**, the owner's model of 15.11: a sporadic reader never pays anything and sees nothing new; a client the rate limiter refuses may buy **0.01 USDC on Base for a 10-minute pass at 600 units a minute** (ten times the free rate), bound to its client key on the server, with no account, no key and no separate paid endpoint. The refusal becomes a **402** that names one exact price (`maxAmountRequired` is the only amount settled, re-read from our own offer, never from the client's header); the retry with `X-PAYMENT` is verified as an EIP-3009 `transferWithAuthorization` for USDC on Base with our own @noble primitives, and settled on chain by the server itself, with no facilitator in the money path. The settle receipt rides out in `X-PAYMENT-RESPONSE`, and the transaction hash is checkable by anyone on BaseScan. Guards, all fail-closed: one settlement at a time with a queue cap (one wallet, one nonce), purchase pacing of one settled purchase per client per 5 minutes stamped before the chain is touched, auth-nonce replay dedupe before any node call, the anchor mirror's fee cap and its hash-equality check on the node's answer, a gas estimate that refuses a payment the chain would revert, and an RPC url that may not be loopback, private, reserved or non-https. **Off by default**: without the host's payee address and settlement key file every refusal stays the plain 429 of every day before, and the free world is byte-identical. `evm/core/stocks/x402.mjs`, wired into the limiter and every refusal path of `apps/stocks-web.mjs`; the buyer's page is `docs/how-to/pay-per-call.md`, the reference section is `docs/reference/http-api.md#paid-passes`, and llms.txt names the pass when passes are on. The limiter's per-second slots widen to Uint16 so a pass's 600 units a minute cannot overflow a byte. **The module itself is a host file and gitignored** (owner, 15.11): the money path is not for the public export, the import in apps/stocks-web.mjs is optional on purpose, a checkout without the file is the free service exactly, and on the host the file is copied by hand and backed up with the host config, the way a key is.

## [0.6.0] - 2026-11-14

### Added
- **`@proofofstock/guard` 0.2.1**, which is 0.2.0's code and nothing else. It exists to be the first version published through the workflow rather than from a laptop, so that it carries npm provenance: the registry records which public commit the tarball was built from, and anyone can check that what they install is what the repository says. 0.2.0 does not carry it and the threat model says so.
- **A threat model, written down** (`docs/explanation/threat-model.md`): who this service does not trust and what it does about each of them, what it refuses to claim, what it does not defend against, and what a successful attack would look like in the order that would hurt most. It is the document an external reviewer should read first, and the honest version of the pitch: there is no money here to take, so the only thing worth attacking is what the service says.
- **The evidence is in the reference now, not only in the answers** (the information audit, 13.11, second pass). Three things were in every answer and in no document, so a reader who did not already know they existed never met them: `issuer_factory` on `/verify` and in the `verify_stock_tokens` fields, `text_evidence` on a case (the contract's own `symbol()` and `name()` at a named block, with the line that asks the chain again), and `/anchors/` as a route, with the shape of a manifest and what a `.ots` proof is. The methodology gains **How we check ourselves**: the factory mirror, the daily exam, the outside check on GitHub's runners and the daily Bitcoin anchors, with how often each runs and what it is for, because the page that explains the sources never said how we find out when one of them is wrong. The landing answers it too, in a question of its own: "Can I check an answer myself, months later?". The README adds the outside check to the list of ways to check us.
- **An empty week is a sentence, not a zero** (the same audit). `recent_impostors` now has a test that runs the real path against a list whose window holds part of it, and over the case that reads worst: with nothing flagged this week, the answer says "No token on Base was first flagged in the last 7 days" and still gives the list's own count, so an agent cannot quote it as "no look-alikes".

### Fixed
- **A mirror is confirmed by somebody who is not the chain's own operator** (audit, 14.11; the last of its findings). "Confirmed in block N" rested on a receipt from the endpoint we sent the transaction to, and those endpoints are run by Coinbase and by Robinhood, the two issuers this service judges: one interested party's word about itself, written into the public record as a fact, and never looked at again. A mirror is now called `confirmed` only once a node run by another operator has said the same thing AND said it about the same bytes: this hash, in a block, succeeded, from and to the one address, value zero, carrying this day and this manifest hash as text. Until then it is `in-block-unwitnessed`, which the answer says in words and the run asks about again every day; after a day with no independent confirmation it is an alert. A node that sees something ELSE at that hash makes the mirror `contradicted`, which is an alert at once and a sentence that asks to be told.
- **A calendar could have told us a Bitcoin block number and we would have published it** (audit, 14.11; spec H4). An OpenTimestamps attestation is a tag and a height, and until now that was enough for the service to say "that hash is in Bitcoin block N" in the one sentence we ask agents to quote. Nothing compared the path in the proof with the block it names, so a hostile or broken calendar could answer with a made-up height and we would have repeated it the same day, for good. Three things changed. A fresh calendar answer is now parsed before it is stored and must contain nothing but a pending attestation: an answer that already claims a block is an answer somebody made up. A completed proof is reported as `bitcoin-claimed`, with the merkle root its path ends at, until the daily run has asked two sources that are not the calendar what the real root of that block is and they have agreed; what it found is public at `/anchors/btc-check-<day>.json`, and a source that disagrees is an alert, not a retry. And the sentence says which of the two it is, in words, rather than letting a claim pass as a fact.
- **The receipt verifier said "the receipt holds" over an impostor's own bytes** (audit, 14.11). A receipt names the frozen issuer list it was decided against by URL, and `checkReceipt` fetched whatever URL it found: anyone could write a receipt saying "listed", serve a list that hashes to what it claims, rehash the receipt, and every check went green, with our own tool fetching the author's URL from the reader's machine. The origin is now pinned to this site, over https, and a receipt pointing anywhere else fails with that as the reason, before anything is fetched.
- **"Our data files hash to X" named the wrong thing** (audit, 14.11): X is the hash of the manifest, which names each data file by its own SHA-256. An agent that hashed the files themselves would have got something else and concluded we had lied.
- **A day could be hashed while it was still being written** (audit, 14.11). The recorder appends its run row when a run finishes, into the file of the day it started, so a run that began at 23:52 could still be writing into yesterday's file when the anchor hashed it at 00:20. Every later reader comparing that file with the manifest would have seen a mismatch indistinguishable from tampering. A file touched in the last five minutes now stops the run with its own exit code, which the unit retries without raising an alert, and the unit waits for the writers.
- **The alert for a proof that never completed went quiet after a week** (audit, 14.11), because the staleness check only looked inside the upgrade window; a day that lost both calendars on its own night was never stamped again at all. Every proof is now checked for staleness however old it is, a recent day with no proof is stamped again, and only the asking of calendars stays windowed.
- **Smaller ones from the same audit:** the transaction hash a node answers is now compared with the one we computed before sending, not merely checked for shape; a proof file is written whole or not at all, like every other piece of evidence; and an error message from a node goes to the journal through `JSON.stringify`, so a newline in it cannot print a line shaped like one of ours.
- **The three reference pages stopped naming a version of their own** (from an audit of the public surface against the service, 13.11): the line was taken out of seven pages, but the passport, the tool and the HTTP references wrote theirs inside a code span, which the test that followed did not look for, so the three most read pages went on announcing the release before for another day, in the raw markdown and in `/llms-full.txt`. Their line is gone too, and the test allows for the code span. The one version a page must show, the `serverInfo` of the `initialize` example in the tool reference, is a placeholder filled in from `package.json` when the docs are loaded, so it is read from the code like every other number that moves.
- **The tool reference quotes the sentences the server actually says** (same audit): it still showed the three `find_stock_token` leads from before the caller's query was taken out of them, which is to say it advertised, as an example, the one thing that was removed as a way to put a stranger's text into our own words. The three lines are the live ones, and a paragraph says why the query stays in the answer as `query` instead.
- **The journal of changes carries no measurement of a run** (same audit, and the rule the owner set for every project): this file is a public page (`/docs/changelog.md`) and part of `/llms-full.txt`, and nine entries still printed counts, shares and timings from real runs, one of them our own traffic. Each entry keeps its decision and its rule and gives up its figures; where they matter they are in the day's report, in `GET /api/exam` or in the `exam` branch. A third party's own published limit (a gateway's call budget, an RPC's retention window) is a fact about that party and stays.
- **The server's own addresses are really read** (13.11, found on the live host minutes after the deploy below): asking which addresses the host holds needs a netlink socket, which the unit's sandbox did not allow, so the call threw, the list came back empty and the server's own visits went on being counted while the code looked right. `stp-web.service` now allows `AF_NETLINK` for that one read (reading only: the unit holds no capability), and a host that still cannot read them says so at startup instead of being silent. The unit has to be installed on the host for this, as for the setting below.
- **The passport fits a phone again** (owner, 12.11): a value such as the issuer price with its source and age could not wrap, and pushed every row of the card, and the chain tabs, past the right edge.

### Added
- **The daily anchor is mirrored on Base and Robinhood Chain, and `verify_anchor` is the seventh MCP tool** (owner, 13.11; built 14.11; spec H4). The hash that goes into Bitcoin through OpenTimestamps is now also written to the two chains this service covers, one transaction a day each: to its own address, value zero, carrying `proofofstock anchor <day> sha256:<hash>` as plain ASCII, so anyone reading the transaction in an explorer sees what it says without a decoder. **Bitcoin stays the root, and that order is the point:** Base is sequenced by Coinbase and Robinhood Chain by Robinhood, which are the two issuers this service checks, so the proof of time lives on the one chain here that none of them operates. The mirrors buy reach and a block of latency instead of a few hours; a mirror that disagrees with the root is a fact about the mirror. `verify_anchor` hands an agent a day's hash, the state of each OpenTimestamps proof (pending, or its Bitcoin block), every mirror transaction and the steps to check all three without us; `/anchors/` names the mirror record beside each day. The transaction is built by hand from two audited primitives (`@noble/curves`, `@noble/hashes`, both pinned), proven against a real transaction taken off Base mainnet, and locked by mutation tests. `scripts/ops/anchor-keygen.mjs` makes the key on the host and prints only its address; `stp-anchor-mirror.service` is the only unit in the project that is given a key, through `LoadCredential`, and the build fails if a second one ever asks. A write whose gas price is out of line is skipped and alerted, never paid; a balance with under a month of writes left raises an alert while there is still time; a transaction the chain took and then dropped is noticed (no receipt and no transaction, which is asked rather than assumed), written again at the nonce it left behind, and alerted if a day stays blockless for a day. Two reviews went over this before it shipped, and what they found was all of one kind: a way to say something that was not so. An OpenTimestamps proof is now checked to commit to THIS manifest before its Bitcoin block is shown beside this hash; a transaction hash from an rpc is checked to be one before it can reach a sentence we ask agents to quote (those rpcs are run by the two issuers we judge); a submitted transaction and a confirmed one are said apart; and a chain that will not say what its base fee is gets no transaction at all, where a missing fee used to read as free and pass the cost cap. Costs a fraction of a cent a day per chain. Setting it up: `deployment/ANCHOR-MIRROR.md`.
- **/stats keeps MCP discovery apart from use** (owner, 13.11): since the registry entry most of what connects is catalogues and health probes, so one bar of "requests" read as demand when it was not (measured on the host, 13.11; the figures are in that day's report, not here). An agent counts as use for a day once it called a tool that day, and every request it sent that day counts with it; the rest is discovery. The split is behaviour, never the client name, which would go stale the day a new crawler appears and is whatever a crawler sends: the name is a label in "Who connected" only. The MCP tile shows how many of the day's agents called a tool and both request counts, the two charts show the flows apart, and a card says that a probe calling a tool counts as use. `scripts/stocks/analytics-report.mjs` says the same. Requests are counted from the rows, not from the top-15 call list, which undercounted.
- **The anchors go into the backup too** (data audit, 13.11; `deployment/BACKUP.md`). `/var/lib/stp-anchors` was outside the copy, and it is the one directory on the host that cannot be rebuilt: a manifest follows from the data, but an OpenTimestamps proof made later attests the day it was made, not the day it covers, so losing it loses the only evidence of **when** the archive existed in this form. `POS_BACKUP_SOURCE` now takes several absolute paths separated by `:` (the unit names `/var/lib/pos:/var/lib/stp-anchors`); a relative path is refused rather than resolved against the working directory. The data root is still the run: without it the backup refuses instead of writing an empty snapshot. A path beside it that is not on the host does not hold the data back, it is listed in `missing_sources` in the status file and `stp-health` raises `backup:sources` naming it, so a short copy is never silent. That list is written only beside a success, so it describes the newest snapshot: a run that finds the path again and then fails to write anything keeps the alert up instead of sending the all-clear. `deployment/BACKUP.md` also writes down four things nobody had: retention is per path set rather than per repository, so a window with a path missing keeps a retention chain of its own; a restore must not trust `latest`, because a snapshot taken during such a window does not hold that path, and the recovery steps now find the newest snapshot that does; retention loses nothing while the day files stay on the host; and a path added to the source has to be readable by `pos-backup`, or restic exits 3 and the run counts as failed although the data did get copied.
- **Glama can prove our MCP endpoint is ours:** `GET /mcp/.well-known/glama.json` answers a claim, before the MCP handler, with no authentication and no redirect. The claim belongs to the host and never to this repository, which is exported publicly: `STP_GLAMA_CLAIM` in `/etc/pos/web.env`, read by `stp-web` (`deployment/PUBLISHING.md`). Without it, or with a malformed one, the path is a plain 404 rather than a wrong claim. nginx serves it as the third and last dot-path allowed; everything else under a dot is still 404. The hygiene test refuses any committed file that carries an ownership claim of ours.
- **"Not counted" on /stats** (owner, 13.11): the Overview tab says who leaves no row, in counts and a date, never an address (a dashboard ends up in a screenshot): how many addresses the host's list holds, how many of its own the server reads or that it cannot read them, loopback, the canary, and that days before 13.11 still hold our own visits. Amber when nothing is set yet, or when the server cannot read its own addresses.
- **The statistics leave out our own visits** (owner, 13.11; `deployment/STATS.md` "Not counting ourselves"). Loopback, every address the host's own interfaces hold and the CI canary (which names itself in every request) are never counted, with nothing to configure. The owner's own address is configuration and stays out of this repository: `STP_ANALYTICS_IGNORE`, read by `stp-web` from `/etc/pos/analytics.env`, takes addresses and CIDR ranges, IPv4 and IPv6, with comments; an empty or missing setting ignores nothing beyond the server itself. An ignored request is dropped before the pseudonym is computed, so it is in no tile, day, country, button or MCP count, and the day file keeps nothing about it. Rows written before this keep being shown; the day files can be deleted.
- **ChatGPT in the landing's connect card** (owner, 13.11): beside "MCP server URL", "Claude Code" and "mcp.json", a "ChatGPT (web)" block names the plans (Pro, Business, Enterprise/Edu) and lists the same five steps as the line above it and the tutorial (Plugins → + → Add custom MCP server, the server URL, No authentication, Create as a plugin and install it, then @ it in a chat). ChatGPT has no command or config file for this, so the block is steps; its copy button copies just the URL, the same one the other blocks show. Tests hold the order of the blocks, the steps and the URL; the beacon counts the new copy button as `copy=mcp-gpt-url`. Copy buttons now return to their own label after a click (before, every one went back to "copy").
- **POS stands on its own data and its own user** (owner, 12.11; `deployment/CUTOVER.md`). Our data moves to a data root of its own, `/var/lib/pos/<chain>/stock-peg`; the outside token streams it reads become an explicit, read-only input, `--token-dataset` / `POS_TOKEN_DATASET_*`, with the fields read listed in `scripts/stocks/data-roots.mjs`. Every unit runs as the user `pos` (the backup as `pos-backup`), none as root; only `stp-impostors` and `stp-health` keep the one capability to read past permissions. `scripts/ops/migrate-pos-data.sh` copies `stock-peg/` with `history/`, verifies it by SHA-256 and never overwrites; the impostor list refuses to write a second history while the first has not been copied. Nothing changes on the host until the runbook is run.
- **Our own backup** (`deployment/BACKUP.md`): restic every 6 hours to a Backblaze B2 bucket of its own (S3 API; owner's choice), credentials only in `/etc/pos/backup.env`, pruned to 2 days of every run, 14 daily, 8 weekly, 12 monthly. `stp-health` alerts when the last success is older than 24 h.
- **An alert when the token streams stop:** per chain, when the newest token-static day file is older than 8 hours (over the longest quiet stretch measured, under the one outage), because the look-alike list is built from them.
- **A bot of its own for the alerts:** the units also read `/etc/pos/alert.env`, which wins over the old file; `deployment/ALERTS.md` says how to swap the token without it passing through a chat.
- **A new impostor case carries what the contract itself said** (spec item G): when a case opens or its kind changes, the impostor run reads the contract's `symbol()` and `name()` at one block (one multicall, through the pool reader's helpers) and stores `text_evidence`: the raw return bytes in hex, the block and its hash, whether they match the collector's text, a `cast call` that asks again, and `needs_archive_rpc` (true on Robinhood Chain). Shown in `/api/history/cases` and MCP. The chain unreachable: `text_evidence: null`. Earlier and backfilled events never get evidence after the fact.
- **A receipt of a check, to keep** (the second moat analysis, 12.11: can a wallet prove, months later, why it showed a warning?). `GET /verify?chain&address&receipt=1` adds a `receipt`: the verdict, the rule and the version that applied it, the issuer list named by its SHA-256 with the URL of that exact list frozen, the factory fact, and the receipt's own SHA-256. `node scripts/receipt-check.mjs receipt.json` checks it later: an edited receipt, a different list, or a rehashed receipt with a changed verdict all fail. `docs/how-to/keep-a-receipt.md`.
- **The issuer's factory, beside the list, in every answer:** the passport, `/verify` and MCP verify carry `issuer_factory`, read from the chain mirror: `created: true` with the block, transaction and log index of the factory's event, or `created: false` with the block it was checked to; `null` while the mirror is catching up. When the issuer's list cannot be read the answer is still 503 and never "listed", but the factory fact rides along, labelled as a second source. The passport card shows it ("made by Coinbase's token factory, block N"), and a token outside the list says when the factory never created it either.
- **Each issuer's list is mirrored from the chain** (owner, 12.11: every chain has a reserve and a mirror). `scripts/stocks/issuer-mirror.mjs`, run by `stp-mirror.timer` every 15 minutes, reads the events of the factory each issuer deploys its tokens from: Coinbase's on Base (from a keyless public gateway, 1,000 blocks a call, backfilling over a few runs) and Robinhood's on Robinhood Chain, found 12.11 from the tokens themselves (each is a proxy on one beacon, made by one factory). It compares that set with the API's list. On Robinhood Chain every listed token was among those the factory had created, and the factory had made a few more the list leaves out (tests, not listed yet). The health check alerts when a listed token was never created by the factory, or when the mirror stops updating. The mirror answers "did the issuer's factory create this contract"; it never turns into "listed".
- **Our data is anchored in Bitcoin once a day** (spec item F; the moat debate of 12.11). `scripts/stocks/anchor.mjs`, run by `stp-anchor.timer` at 00:20 UTC, writes a manifest of the SHA-256 of every data file the previous day produced (readings, run rows, case archive, registry snapshots), chained to the manifest before it, and sends its SHA-256 to two OpenTimestamps calendars. Manifests and proofs are public at `/anchors/`; `docs/how-to/verify-an-anchor.md` shows how to check one with `ots verify`. It proves when the files existed in this form, not that they are right. No key, wallet or transaction of ours.

### Changed
- **"No key" is now said only where it is true** (14.11). The anchor mirrors mean the project holds one signing key, so every sentence claiming we hold none was rewritten in the same change that introduced it, rather than later: the connect card, the FAQ answer and its JSON-LD, the README, `SECURITY.md`, the tools reference, the SEO description, `llms.txt` and the terminal. What is said instead is the true and more useful thing: no wallet, no sign-in and no tool that signs for a caller, and the one key we do have sits on our own host, writes our daily anchor from its own address with value zero, and cannot be made to sign anything by anyone who calls us. `apps/landing-faq.test.mjs` now requires that disclosure to be in the FAQ, not only in a document.
- **The README says how to check us:** a section on the list hash, receipts, the issuer factory read from the chain, replayable prices, the daily exam and the Bitcoin anchors; the docs index links the two new how-to guides.
- **A rate limit during the mirror's backfill is a pause, not a failure:** the keyless Base gateway refused after about 200 calls on the first run and the unit alerted. Progress is kept, the next run goes on, and the Base pace is 300 ms.
- **The GeckoTerminal lane keeps to its budget:** a token whose page count is not known yet counts as the most (3 pages), not 2. The first run after the lane shipped went over its budget, and the run's length followed; the refusals went with it.
- **Two claims now say only what is true** (found in the moat debate, 12.11): the guard's README no longer shows `npm install @proofofstock/guard` as if it were published (it is not yet), and the methodology gives the measured window of Robinhood Chain's public RPC, about 6,200 blocks or 11 minutes (it said about an hour): older price evidence there needs an archive node to replay.
- **The recorder no longer spends three quarters of a run waiting** (steps 1 to 3 of the recorder speed plan, after an independent review and the measured runs of 12.11):
  - **GeckoTerminal top-ups run as one paced lane beside the DexScreener loop**, at most 4 (Base) and 10 (Robinhood) requests a run, 12.5 s apart. Its keyless API allows about 5 calls a minute per IP, and it refused a large share of a Robinhood run's requests. The tokens topped up are those whose DexScreener list was full, the longest without a top-up first. A token that has a pool only GeckoTerminal sees and the chain cannot read counts an hour older. A token not topped up keeps the pools it learned, read on the chain, and its row carries `pools.topped_up_at`. The run row counts `supplement_deferred`.
  - **DexScreener is paced by the start of each request** (250 ms, 240 a minute, 80% of its 300), not by a fixed pause after every token.
  - **A warning before the deadline:** the health check alerts when two runs in a row used 80% or more of their time budget, and resolves when two are back under 70%.

## [0.5.1] - 2026-11-12

### Added
- **Every MCP tool argument has a description, and server.json an icon** (mcptry, 12.11: agents pick tools and fill arguments from these). A test refuses a tool argument without one.
- **A private dashboard for the owner at `/stats`** (owner, 12.11): visits by day with bars, the day in detail (pages, countries, buttons, searches, passports), MCP clients and tool calls, the recorder's last runs per chain (time against budget, top-ups, 429s, the chain breaker) and the latest exam. Aggregates only, every value escaped, no script and no beacon. Closed twice: nginx basic auth with the owner's password file, and a header only that location sets (every other location clears it), so the app answers 404 to anything else. `deployment/STATS.md` says how to set the password.
- **The public exam on the landing** (owner, 12.11): a small chip with the day and the result, linking to the reports on GitHub (moved on 13.11 out of the terminal status bar to the proof links beside Status); the `exam` command prints the last one (what was asked, each metric, the set's SHA-256, how to rerun it); one FAQ question, "How do we know the answers are right?". The page never calls GitHub: the server reads `reports/latest.json` from the `exam` branch at most every 30 minutes, in the background, and `GET /api/exam` answers from memory with numbers and checked strings only (`apps/stocks-exam.mjs`). A body over 256 KB, an HTML page or a report of the wrong shape is refused; a failed read or a report older than 36 hours hides the chip, never an old result shown as current.
- **ChatGPT next to Claude in "Ask it from your agent":** one line each for Claude, ChatGPT (web; Pro, Business, Enterprise/Edu: Plugins → + → Add custom MCP server → the URL, No authentication → Create as a plugin, as OpenAI's help center describes it now, without Developer mode), then Claude Code and other clients. The tutorial `docs/tutorials/connect-an-agent.md` and `docs/stocks-passport-agent.md` give the same steps. A landing test holds the three lines and that the URL to paste is the one the command and the JSON name.
- **The recorder says where its time goes** (owner, 12.11: a Robinhood run reached its 9-minute deadline): each run row now carries `duration_s`, `budget_s` and `timing`, every outside request by source (issuer, DexScreener, GeckoTerminal, RPC block reads, RPC eth_call) with count, total, p50, p95 and max, timed until the whole answer has arrived. Measurement only: no reading changes. Step 1 of the recorder speed plan.
- **Ready for the official MCP registry under our own domain, `xyz.proofofstock/proof-of-stock`** (owner, 12.11): the site serves the registry's proof at `/.well-known/mcp-registry-auth` (a public key, `deployment/mcp-registry-auth`; the nginx host lets this one dot-path through, like security.txt), and `.github/workflows/mcp-registry.yml` publishes `server.json` by hand from the public repository, with `mcp-publisher` pinned by the SHA-256 of its release archive and the private key only in a repository secret. `server.json`'s description now fits the registry's 100 characters.
- **The hero says "ask it from your agent" in its empty corner:** a small card types out a real MCP call, `verify_stock_tokens` on NVDAc with the answer's own fields, under a dotted wire from "agent" to "proof of stock" that a dot crosses now and then. The whole card leads to the agents section, scrolling smoothly. Wide screens only; it stands still under reduced motion.
- **A flagged address on /history opens on the explorer, after a warning** (owner, 12.11): the first click unfolds "This is a look-alike, not the stock", what it is not, and not to buy, approve or send to it; the second opens the contract on the chain's explorer. A details element, so it works without a page script. A token the issuer has listed since opens directly. The address moved to the end of the line.
- **A public exam, once a day** (`scripts/exam.mjs`, `.github/workflows/exam.yml`): every token on the issuers' lists, the look-alikes of the week, strangers (the chains' dollar and ETH tokens, and never-deployed addresses derived from the date) and listed tokens asked on the other chain, with the right answers read from the issuers themselves. It scores false "listed", false "not listed", real tokens called fakes, look-alikes caught, minted against total_supply, refusals, list_proof against the issuer's list, price evidence replayed on chain, and latency. The report, with the set's SHA-256, is committed to the `exam` branch of the public repository; anyone can rerun it. First run 12.11; each day's numbers are in `GET /api/exam` and in that branch, never here.
- **An outside check every 30 minutes** (`scripts/canary.mjs`, `.github/workflows/canary.yml`, GitHub's runners, public repository only): the page and the freshness of lists and prices, a known listed token and a known look-alike, the MCP tool list, each issuer list hashed independently from the issuer's own API against our `list_proof`, and the passport's on-chain price evidence called again at its block for the same bytes. A failure is a red run and, with the repository's Telegram secrets, a message.
- **Fault drills on recorded real issuer answers** (`apps/fault-drills.test.mjs`, `tests/fixtures/issuers/`): a 503, a 429, an HTML page, a renamed list, a record without its address and the network down each make both readers throw, the site answer from the last good list for 15 minutes marked stale, and then "registry unavailable" (503), never "not listed". A new field and a changed type are seen by the shape check.
- **A new strong impostor kind, `registry_name`:** a token whose whole name is a listed company's name (`NVIDIA`, `McDonald's`, `Marvell Technology`), compared without case, punctuation and the corporate ending, is now published on the impostor list, in `/verify` and in MCP. A name that only contains the company does not count, nor one shorter than three letters; the issuer's own naming stays `issuer_name_suffix`. Why: an eye check of tokens that resembled a listed stock by meaning found that real copies mostly took the company's name as it is, and the symbol and suffix rules let all of them through. `impostors.json` `counts` gains the key.
- **Alerts in Telegram** (`deployment/ALERTS.md`): a failed unit (`OnFailure=`), and a health check every 15 minutes (`stp-health`) on the site's own numbers and the recorder's last run: an issuer list not read for 15 minutes, stale readings, an old look-alike list, a stopped recorder, DexScreener failing for over 20% of a run, the chain unreadable, sources disagreeing, and a change in a third party's format. Once an hour at most per alert, and once when it clears. Until now an ALARM went to the journal only.
- **Format changes are seen the day they happen:** the recorder keeps the shape of every Coinbase, Robinhood and DexScreener answer (`evm/core/stocks/shape.mjs`, `stock-peg/shapes.json`) and writes what changed into its run row (`shape_changes`): a new field, a field gone, a changed type, a list that shrank by over 10%.
- **`@proofofstock/guard` 0.2.0** (spec PR E): no evidence, no buy (a listed answer needs a fresh, non-stale `list_proof`, `maxRegistryAgeS` 900); `checkListProof()` reads the issuer's own list and checks the digest and the address; `crossCheck` option; `verifyMany` and `beforeBuyMany` (50 at a time); `beforeBuy` never throws (`invalid_input`); one retry on a network error or 503, none on 429; a `user-agent`; hand-written types; `require()` works (Node 20.19+). A parity test holds its digest equal to the server's. ⚠ Breaking: a listed answer without `list_proof` is now `unknown`.
- **`GET /verify?addresses=`: up to 50 addresses in one request** over HTTP, as MCP `verify_stock_tokens` already allowed: one read of the list and one `list_proof` for the batch, ⌈n/10⌉ units of the rate limit. Larger batches are planned as a paid route (owner, 12.11).
- **The passport shows what its premium rests on** (`latest.price_evidence`: the pool read at a block with a command to repeat it, or `evidence: "none"`, also for readings from before the chain was read; `latest.reference_evidence`). The evidence rule now asks for it next to every premium, and a lock proves the tests notice when it goes missing.
- **The recorder reads every pool from the chain itself**, at one block per token, in one Multicall3 call on the chain's public RPC: Uniswap v3 and its forks (`slot0` and both balances), constant-product pools (`getReserves`), and Uniswap v4 (`StateView.getSlot0`, a price only). Pools come from a pool book of everything DexScreener and GeckoTerminal ever listed against a stablecoin or WETH, plus the main factories every 6 hours. If the chain cannot be read, the reading is the aggregators' exactly as before; if DexScreener cannot be read, the chain's pools give the reading (`pools.source: "onchain"`) instead of `pairs_unavailable`.
- **Every reading says what its DEX price rests on** (`price_evidence`, the DEX leg only): for a price from the chain, the block, its hash, the aggregate3 calldata and the bytes returned, and a `cast call --block` line that returns them again (Robinhood's public RPC keeps no state older than about an hour: `reproduce_needs: "archive_rpc"`); for a price from an aggregator alone, `{ "evidence": "none" }`. The issuer's reference is named for what it is: `reference_evidence: "issuer_api_not_reproducible"`.
- Short-lived private copies of the aggregators' answers behind a premium, for our own error checking: off unless `STP_RAW_SNAPSHOTS=1`, outside the dataset tree (`/var/lib/stp-raw`, 0700/0600), 30 days rolling, capped, never served (the web unit cannot see the path) and never at the cost of a reading.
- `premium_refused: "sources_disagree"` and the passport note `sources_disagree`: the chain and an aggregator priced the deepest pool more than 2% apart. `pools.source` gains `dexscreener+onchain`, `dexscreener+geckoterminal+onchain` and `onchain`; `pools.onchain_error` and the run row's `onchain` are new.
- **A list by its hash: `GET /api/list/<hex>`** (and `/addresses`). A verdict's `list_proof` now names `list_url` and `addresses_url`, so it stays checkable after the issuer has changed its list: the bytes hash to `registry_hash`, the address lines to `addresses_sha256`. Served from the server's recent reads and the archive, re-hashed before they leave, cached as immutable.
- **A wall of findings on the landing page:** the look-alikes flagged this week from the case archive, both chains, with the open counts, and our misses too (a token we flagged that the issuer later listed is shown as "later listed by the issuer: we were early or wrong"). A row opens its passport in the terminal. The token's own symbol is shown as text in a cell only; no links out, no deployer. Analytics: `board:open` and the `findings` section.
- **The evidence rule: no evidence, no claim.** Every positive statement an answer makes carries the field that backs it, or is `null`; the methodology shows the table, `evm/core/stocks/evidence-rule.mjs` checks every kind of answer in the tests, and a mutation lock proves they notice.
- **Every verdict names the list it was decided against, so anyone can check it** (`list_proof` on `GET /verify`, the passport and MCP `verify_stock_tokens`, once per batch). Each 5-minute read of an issuer list is stamped with the SHA-256 of its sorted addresses and a `curl | jq | sort | sha256sum` command that computes the same digest from the issuer's API (matched on both live APIs, 12.11), the canonical `registry_hash` the archive at `/api/history/registry` chains with `prev_hash`, when it was read, and `stale` when the latest read failed. A verdict and its proof come from one registry snapshot. From an outside review: the note says the archive holds a list "once the recorder has read it", never that it already does.
- **The terminal waits with a cursor:** a quiet blinking block at the start of an empty, unfocused input line, so it reads as a real prompt; focus brings the browser's own caret. It does not blink under reduced motion.

### Changed
- **The client name in our connect instructions is now `proofofstock`** (owner, 12.11), not `stock-passport`: `claude mcp add --transport http proofofstock https://proofofstock.xyz/mcp` and the `"proofofstock"` key in the JSON, on the landing, in both READMEs, the agent page and the tutorial. Only the name a client stores locally changes, so an existing `stock-passport` entry keeps working; the tutorial says how to remove it so the tools do not show twice. The server's own `serverInfo.name` stays `proof-of-stock`, matching the registry name `xyz.proofofstock/proof-of-stock`.
- **A slow source can no longer eat the recorder's deadline** (12.11, step 0 of the recorder speed plan, after an independent review): DexScreener requests time out at 6 s (was 15), GeckoTerminal pages at 8 s (was 15), a token's RPC reads at 5 s (was 10; the factories' large discovery call keeps 15 s). After 5 tokens in a row whose chain read failed, the run stops asking the chain (`onchain.breaker` in the run row says when), the rows stand on DexScreener, and the pool book keeps learning. The run row's `timing` now counts per source the answers refused as rate limited (`n_429`) and the other failures (`n_failed`): GeckoTerminal top-ups fail a few times a run and nothing said why.
- **Where the chain and an aggregator both see a pool, the chain's price and liquidity are used.** On Base, a group of pools from one Aerodrome factory that DexScreener reported tens of thousands of dollars deep held dust instead, and many of the Base tokens with an eligible pool were priced from one of them. Those readings now move to another pool or to `no_eligible_pool`, so the Base series changes from this release on. A pool read from the chain never sets its own depth: the stock token's side is valued at the issuer's reference price, or not counted without one.
- **Switching chains does not ask the same question again.** The page keeps a lookup (find, passport, verify) for a minute, in flight too, so tabs clicked back and forth cost the server and the visitor's rate limit nothing (owner, 12.11). Failures are never kept; status, the tape and the board stay live.
- **The landing and the footer name no pool provider:** "public DEX pool data", with the methodology linked. The sources are still named where they matter: in the methodology, the passport reference and each answer's `sources`.
- **The footer is tighter, and X, Telegram and GitHub are the last thing on the page:** three icons at the end of the bottom line, after the version; the GitHub pill leaves the link row. The docs footer ends with the same three icons.
- **A listed passport says what listed is not:** on the site and as the last sentence of the MCP passport lead, "Listed says which contract is the issuer's, not that its price is fair."
- **The row validator lives beside its schemas** (`schemas/v2/validate.mjs`, was `base/dataset-v2/schema-validator.mjs`): the old path looked like a published dataset. It held no data.
- `marked` 18.2.0 (was 15.0.12); every docs page renders the same.

### Security
- **The rate limit is a sliding window: 60 units in any 60 seconds**, per client address (IPv6 by its /56), with the same units as before. It counted per calendar minute, so a steady series that crossed a minute boundary got two minutes' worth, which an external audit (12.11) showed by sending well over the limit inside one minute without being refused. Now 60 pass wherever the series starts. A refused request costs nothing, so a client that waits `Retry-After: 60` is let in again.
- **From an external audit of the MCP server (12.11), three small items:** `/mcp` answers a body that is not `application/json` with 415 (a page on another site can send text/plain or a form without a preflight); nginx names no version on its own error pages (`server_tokens off`); `/.well-known/security.txt` (RFC 9116) names hello@proofofstock.xyz, GitHub's private reporting and SECURITY.md, and expires a year after each answer.
- **`since` must be a whole ISO time** (MCP `recent_impostors`, `/api/history/cases`). `Date.parse` accepts `2026-11-09 (any text)`, and the MCP lead, the sentence an agent is told to quote, repeated `since` as given: a caller's text could ride on a valid date into our own words. Anything after the time is now `-32602` (HTTP: 400). From a GLM audit of the MCP servers, 12.11.

### Fixed
- **A jump to a section no longer lands under the ticker** (owner, 12.11): "Ask it from your agent" and the other anchors, and the terminal, now stop below the sticky ticker bar (`scroll-padding-top` on the page). Checked at 1440 and 375 px.
- **"biggest gaps now" and the `now` command answer again.** The wall of findings had a function with the same name as the one behind `now`, and the later one replaced it, so `now` printed nothing (since the wall shipped). The wall's function is renamed, and a test fails on any name declared twice in the page script.
- **Every key in the terminal's status bar is a button:** `history` puts the last command back in the prompt (as the up arrow does), `help` runs help, `clear` clears, as before.
- **The wall of findings shows no empty table head** when the week has no case: only the counts and the empty-state line.
- **A test keeps Cyrillic letters and em or en dashes out of the tracked tree** (`scripts/text-hygiene.test.mjs`, owner, 12.11), in code, comments, docs and file names.
- **Nothing says a Robinhood token is minted any more.** Robinhood reports no supply; the token list (`minted` per token and its count), `find_stock_token`, the matrix cell and the stdio server said `true`. One `mintedOf()` decides everywhere; the archive's `registry_hash` is unchanged.
- **The stdio MCP server holds callers to the schemas it advertises** (`hours` past 720, an unknown argument, a number as `query` ran) and answers bad input as the HTTP server does: an unknown tool or bad argument is `-32602`, an `id` of `null` is `-32600`, a client's response and every notification get no reply, and the protocol version is negotiated. Both servers share one argument check (`scripts/lib/mcp-args.mjs`).
- **The visit counter counts a landing section only after it has been on screen for a second.** It counted every section within half a second of some page loads (a restored scroll, a jump to the footer), which said the whole page had been read.
- **`premium_at_reference_time` is the same value on every route:** the matrix took it from the 72 h the site holds, the passport from its 24 h, so with an issuer price over a day old (a weekend) the matrix showed a reading the passport did not. Both use the public window now (`PUBLIC_WINDOW_H`).
- **The brand mark in the footer and the docs bar carries the icon inline:** as a file it was cached a day by the CDN and showed the old icon after 0.5.0.

## [0.5.0] - 2026-11-11

### Added
- **The source is public:** https://github.com/proofofstock/proof-of-stock. The site footer and the docs link to it.
- **The footer links the project on X (@proofofstock) and on Telegram (t.me/proofofstock1)**, with icons drawn in the site's own line style; the organisation's JSON-LD names the same profiles as `sameAs`.
- **The visit counter sees what people do, as kinds of action:** which button under the headline, what kind of search (ticker, name, ISIN, address) and whether it found anything, typed commands, which question opened, which sections were scrolled into view, what was copied, which kind of outside link was followed, the chain switch. A fixed list of kinds and values; never the text typed, no recording, no third party (docs/legal.md). The daily report has a line per kind.
- **Questions on the landing** (`#faq`): six questions a visitor or an agent developer doubts before trusting it (listed is not a price verdict, not listed is not proof of a fake, where the data comes from, how old an answer can be and what happens when a source is down, whether an agent is safe, cost), in words that stay true as issuers are added; the same text as FAQPage JSON-LD. The hero names no single issuer in its sentence.
- **Search engines, AI crawlers and link previews** (from an 11.11 audit of the live site: no robots rules, no sitemap, no canonical link, a text-only preview on `/` and none elsewhere, no structured data):
  - `/robots.txt` allows every page and keeps `/api/`, `/verify` and `/mcp` out; it names `/sitemap.xml`, which lists the home, the docs, `/status`, `/history` and one short link per issuer-listed token (`/?base=NVDAc`), from the registries in memory.
  - Every page names its canonical link (the docs home is `/docs/`; a token is its short link), and a markdown docs page points at its HTML one with a `Link` header. JSON answers carry `X-Robots-Tag: noindex`, and so does the empty passport of an address that is neither listed nor a listed impostor.
  - A 1200×630 preview image in the site's style (`/og.png`, from `scripts/og/og.html`) and a large Twitter card on every page; the docs, `/status` and `/history` get Open Graph tags too, and `/status` a description.
  - JSON-LD: the organisation (Proof of Stock, hello@proofofstock.xyz), the site, the web app and the MCP server on the home; a TechArticle per docs page; a WebPage elsewhere. A PNG icon (`/logo.png`, also `/favicon.ico`).
  - `/llms.txt` starts with where an agent begins: the MCP server, the HTTP API, the passport schema, the guard and `/llms-full.txt`.
  - **The site is named Proof of Stock** in every `<title>`, link preview, the JSON-LD and `/llms.txt` (was Stock Token Passport); a token's page keeps its ticker and chain first (`NVDAc (NVIDIA) on Base: … · Proof of Stock`).

### Changed
- **A new site icon** (the owner's): a blue disc cut by a notched band. It is the favicon on every page, the touch icon and the organisation's logo (512 px), the brand mark in the footer and the docs bar, and the mark on the link preview.
- **robots.txt names the search and AI crawlers** of OpenAI, Anthropic, Google, Perplexity, Meta, Apple, Amazon, Mistral, Microsoft, Common Crawl, DuckDuckGo and Cohere, with the same rules as every other crawler: the pages, docs and llms.txt open, the JSON API and /mcp out.
- **The name is Proof of Stock** on every page, in MCP (`serverInfo.name: proof-of-stock`) and in `server.json`; the guard is `@proofofstock/guard` (not published yet). The rights line says the code is MIT.
- **The first screen says what the site is:** "Is this stock token the real one?", one sentence on what it checks, and chips "biggest gaps now" and "known fakes". A passport opens with the verdict in words and when the issuer list was read; "reference" is "issuer price" and "difference" is "on-chain vs issuer", with what + means and the reading's age. The greeting says how many listed tokens have prices. The colour legend matches the colours (green above the issuer, red below). Errors are sentences (no connection, too many checks). A section says what the service cannot do: it only reads.
- **Accessibility:** faint text at 4.7:1 contrast, the headline is the page's h1, the chain switch is toggle buttons, the typed greeting is announced once.
- **The changelog is a docs page:** `/docs/changelog.md`, in the docs menu under Releases; the footer version links there and `/CHANGELOG.md` redirects to it.

### Security
- **Both CIs name every GitHub Action by its commit** (`actions/checkout` and `actions/setup-node` v4.4.0), not by a tag that can be moved; a test keeps it so.
- **A token's own symbol and name are treated as a stranger's text.** For a token outside the issuer registry they are published as one-line labels (invisible and control characters removed, cut to 32 and 64 characters), never put into a sentence the service says (the MCP lead of `recent_impostors`, an impostor page's title and link preview), and every answer that carries them says so in `untrusted_text`. The MCP server's instructions say the same. An agent reading our answers could otherwise be handed instructions through a token's name.
- **The impostor rule compares normalized text:** an invisible character or a full-width letter in a symbol was a way past the exact comparison. Rule version `impostor-strong-v2`.

### Fixed
- **The same share on the other chain shows no price older than the passport's window**, like the passport's own `latest` (it could show one up to 72 h old).
- **The site:** the status bar showed when the server last read its files as the age of the readings; it now shows when a price was last read. A pasted address gets the chart and the by-session table, as a ticker search does. Aerodrome pools are named.
- **The docs match the code:** `latest` follows `hours`, `no_readings` after 72 h without a reading, the `case` field, `internal error` on MCP, `window_days` and `older` on the impostor list, the rate limit in units, GeckoTerminal's trigger, the fourth pool rule; the alert script in "Alert when the gap is wide" no longer crashes at its first alert.

## [0.4.0] - 2026-11-11

### Fixed
- **The case archive keeps what it knows** (from the 11.11 review): an archive or stream that cannot be read is an error, not an empty one, so no run backfills every case again and the site keeps its last good copy; a damaged line in a token stream makes the list partial, so it closes no case as gone; a row appended after a torn last line is no longer lost. The recorder exits non-zero when it dies midway or writes an invalid row.
- **The guard believes only a well-formed answer:** `listed` must be a boolean about the address asked; anything else is `unknown` and refuses the buy (a `listed: "false"` string used to allow it).
- **Smaller fixes:** `/history` printed a literal `${BULK_WINDOW_DAYS}` when empty; a registry row without its lists stopped that chain's history; the visit counter credited a passport's seconds to the next one; the docs say a passport costs 3 units, 24 h and IPv6 /56.
- **From a code review (11.11):** `?chain=constructor` and other Object member names are a 400 (they answered 500); no raw error text, paths included, reaches a public answer or an MCP client; a client that arrives while the rate-limit table is full keeps its 60 units a minute (it passed uncounted); `/healthz` is 503 until an issuer registry is loaded, and a deploy is refused while another runs, rolls back on a failed restart and health-checks the rollback.
- **From a site audit:** /llms-full.txt links are absolute (relative to the one file they all 404ed); the terminal says "impostors" and "issuer-listed" instead of "fakes" and "verified"; /history says when its case archive starts instead of a dash; the guard is described as unpublished, not private; /api/status documents its impostor fields.
- **The contact address is the project's own:** hello@proofofstock.xyz on the legal page, in place of an inherited mailbox.
- **From a code review (11.11), the server side:** one client re-requesting a page can no longer fill the visit counter's day: each daily pseudonym gets at most 200 page loads and 400 beacons a day. `/status` and `/history` are built once per 30 s instead of on every request. The recorder stops itself short of its unit's timeout (no GeckoTerminal top-ups in the last 90 s, no more tokens at the deadline) and still writes its run row, which counts what it skipped in `supplement_skipped`. nginx keys its limits by an IPv6 /56 like the app, limits connections on the older names too, and sends HSTS; the site's unit hides other processes and writes its files private.

### Changed
- **No price older than the passport's window:** past 24 h without a reading, `latest` is `null` and `notes` carry `reading_stale`, instead of the last price the recorder left.
- **The two timed jobs run sandboxed like the site**, CI runs with a read-only token and `npm ci` only, and the public export is dry-run on every push.
- **⚠ Breaking: `/api/history/cases` has no cursor.** It answers the newest 50 events of the window at most; `cursor` is ignored and `next` is gone. Paging read the whole week 50 rows at a time, which the cap is there to prevent. `count` still says how many the window holds.
- **⚠ Breaking: no deployer address in public answers.** `/api/impostors` items and the passport's `impostor_listing` carry `same_deployer_impostors` (how many other listed impostors share the deployer) instead of `deployer`. The address is the collector's work.
- **The rate limit keys IPv6 by /56** (was /64), the block an ISP gives one customer, so one free /48 is 256 clients instead of 65,536.
- **Switching chain from the tabs repeats the last search there**, and says so in the terminal. Before, a Base passport stayed on screen under a Robinhood link. An address search is answered on both chains anyway, so it is not repeated.
- **The tape runs smoothly.** The background glow is a gradient instead of a 100 px blur filter that was redrawn every frame, the terminal no longer blurs the moving background behind it, and the tape no longer rebuilds itself when only the order of its tokens changes.
- **The footer and the docs say "beta".**
- **Charts open on GeckoTerminal** (CoinGecko's DEX charts) instead of DexScreener: `links.dex`, the passport's chart button and each pool row. DexScreener is still one of the price sources.
- **⚠ Breaking: lists are a window, an address is answered whole.** The archive and the recorder's prices are what nobody else has, so they are no longer a download:
  - `/api/history/cases`, `/api/impostors` and MCP `recent_impostors` list only the last 7 days, at most 50 rows; backfilled cases are not listed. They say so (`window_days`, `older`).
  - A passport shows at most 24 h (was 72), carries `series_points` only with `series=1`, and costs 3 units of the per-minute limit.
  - Any one address still gets its whole case and its passport; the counts cover the whole archive. The full archive is available on request.
- **Prices are coloured by direction.** An on-chain price above the issuer's is green and one below is red; under 0.5% it stays neutral, beyond 2% it is bold. Until now the colour was the gap's size whatever its sign, so a rise showed red. The tape is labelled "vs issuer", because its number is the gap to the issuer's price, not a price change.
- **The site is proofofstock.xyz.** Every link, the MCP URL (`https://proofofstock.xyz/mcp`), `server.json`, the docs and the guard default point there. stockofproof.xyz and tickerproof.xyz redirect every page to it, but serve `/mcp` in place, because an MCP client POSTs and a redirected POST is not reliably followed: agents set up with the old URL keep working. `deployment/nginx/proofofstock.xyz.conf` replaces `stockofproof.xyz.conf`.

### Added
- **Our own visit counter** (`apps/stocks-analytics.mjs`, `apps/stocks-web/beacon.js`, `scripts/stocks/analytics-report.mjs`), with no cookie, no third party and no stored address ([What we count](docs/legal.md#what-we-count)). Every page counts which page was shown and for how many visible seconds, the open passport and the referring host. The server counts the pages it sent by requester class (browser, bot, tool) and MCP calls by tool. A visitor is a daily pseudonym whose key lives only in memory. It is on only where `STP_ANALYTICS_DIR` is set (the unit sets `/var/lib/stp-analytics`), so tests and the deploy gate never write to it.
- **The history is public** (TZ §H6): the page `/history` and `GET /api/history/cases` and `/api/history/registry` (`apps/stocks-history.mjs`). Per chain: the registry snapshots, the snapshot in force on any day, and the case timeline, each event dated and marked observed or backfilled. A backfilled case says "first seen by our collector", never "flagged by us". `/verify` and `/api/passport` gain `case`; the passport says when a contract the issuer now lists was on our impostor list before. Nothing is read from disk on a request: the archive is loaded with the background refresh.
- **Source links to GitHub, hidden until the repository is public.** They are a footer chip with the GitHub mark, a link in the docs top bar and "Source on GitHub" in the docs footer. They show only when `package.json` `stp.source_public` is true; it is false today, so no page links to a 404. `package.json` gains `repository`.
- **History starts accumulating** (`evm/core/stocks/history.mjs`, TZ §H1-H2). Files go under `<root>/stock-peg/history/`.
  - **H1, the impostor case archive:** `cases-*.jsonl` holds one row per change of a case: `opened`, `kind_changed`, `listed` (the issuer listed it) or `gone`. It is append-only; a case's state is the replay of its rows.
    - The first archive of a chain is written as `backfilled`, with `flagged_at` null and the `first_seen_at` our collector recorded.
    - A partial list (a torn day file, or truncation) closes nothing.
  - **H2, registry snapshots:** `registry-*.jsonl` gets the full canonical list without prices, its hash, the previous hash and what changed by address, written only when the registry changed.
  - **Who writes them:** the existing `stp-impostors` and `stp-peg` units, after their own output. A history failure fails the unit loudly and never withholds the public files.
  - Schemas `schemas/v2/stock-case.schema.json` and `stock-registry-snapshot.schema.json`, tests, and `tests/locks/stock-history.mutations.json` (5 mutations).
- **A Coinbase-style query finds the share on Robinhood:** `TSLAc` with no exact match retries as the bare ticker `TSLA`, exact matches only, and says so in `reason` and `query_normalized`.
- **MIT licence** (`LICENSE`).
- **The guard can be published:** `@stockofproof/guard` is no longer private and ships its licence.
- **`server.json` for the official MCP registry.**

  The owner's publishing steps are in `deployment/PUBLISHING.md`.
- **The docs are web pages.** A browser opening `/docs/...` gets HTML:
  - a top bar with search (titles and section headings; ⌘K, Ctrl+K or `/`);
  - catalogs with icons on the left, contents on the right, previous/next at the end;
  - tools and routes drawn as signature cards;
  - a docs home with a "will never" safety card.

  Agents, curl and `?format=md` still get the markdown itself. Markdown is rendered by `marked` (new dependency, pinned to 15.0.12). Raw HTML in the docs is escaped, except `<a id>` anchors.
- **`/status` is a page for people.** It shows each part per chain (issuer registry, price readings, impostor list) as up to date, running late or not updating, against its own schedule, and it refreshes every minute. `/api/status` stays the JSON for code and now includes the impostor list's age. The footer's Status dot takes the same colour.

### Changed
- **The footer is redesigned:**
  - brand and tagline;
  - documentation and status links as chips in the page's style, with a live dot on Status;
  - one short note;
  - a rights line ("© 2026 Stock Token Passport. All rights reserved.");
  - Legal, and the version with its release date, taken from this changelog.
- **The landing names all six MCP tools** and links the tool reference.

## [0.3.0] - 2026-11-10

### Added
- **Documentation** at `/docs/`, as markdown, arranged as tutorials, how-to guides, reference and explanation:
  - a field-by-field passport reference with a JSON Schema;
  - a tool reference with curl examples, errors and limits;
  - an HTTP API reference with monitoring notes;
  - a methodology page with known limitations;
  - one canonical legal page.
- **`/llms.txt` and `/llms-full.txt`**, an index and the full docs for agents (llmstxt.org).
- **Base ↔ Robinhood premium matrix:** `GET /api/matrix`, MCP `compare_venues`, terminal command `matrix`. Venues are
  paired by ISIN, and premiums are compared, never raw prices.
- **Impostor radar, static part, internal only:** address look-alikes and Coinbase vanity-prefix signals, with a
  self-check. They go to `impostor-signals.internal.json` and are not published until measured.
- **Chart legend** for market phases and price holes; dotted bridges over holes of up to 2 h.
- **Pool links:** each pool in a passport links to that pool on DexScreener.
- **Own deploy:** `scripts/ship.sh` and `scripts/deploy.sh` (pinned releases under `/opt/stp`, gated by the full test
  suite), and units `stp-web`, `stp-peg`, `stp-impostors`.

### Changed
- **The project lives in this repository.** Until now it lived inside our collector's repository.
- **The disclaimer is one canonical text** (`docs/legal.md`). Tool descriptions and the MCP instructions point at it
  instead of repeating it.
- **The MCP `serverInfo.version`** comes from `package.json`.

### Fixed
- **Quarantined readings:** those of 2026-11-09 17:30-19:55 UTC priced through memecoin pools (circular prices) no
  longer reach charts or statistics.

## [0.2.0] - 2026-11-10

### Added
- **`GET /verify` and `GET /badge.svg`:** the one-bit registry check, and an embeddable badge that prints the address
  it vouches for.
- **MCP `verify_stock_tokens`** (up to 50 addresses) and **`recent_impostors`**.
- **`@stockofproof/guard`:** a pre-trade check for agents, with an AgentKit action.
- **Short links** for listed tokens (`?base=NVDAc`).
- **Copy the contract with a click.**
- **A seamless live tape** that refreshes in place.

### Changed
- **Exact search:** a ticker or ISIN that matches exactly returns only those tokens; other matches carry
  `match_quality`.
- **Pools count only against a dollar stable or wrapped ETH**, matched by address.
- **Plain text everywhere.**
- **The black and Base-blue palette.**

## [0.1.0] - 2026-11-08

### Added
- The passport, the recorder (every 15 min), the impostor list and the public site.
